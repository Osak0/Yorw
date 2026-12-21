import json
import re
import time
from fastapi import HTTPException
from threading import Event
from ..research_tools import ResearchTools
from ..providers import ProbeError
from .context import build_context, trim_tools
from .registration import register_tools
from .policy import Budget, check_current
from .budget_settings import defaults
from ..model_limits import model_limits
from .document_review import REVIEW_GUIDANCE, review_issues, review_requested
from .gateway import model_turn
from .executor import Executor
from .prompts import Intent
from .task_service import POLICIES, TaskKind
from ..web_research import WebTask
from .optimization import ToolRoute, execute_turn, normalize_source_labels


def run_task(host, tid: str, config: dict, key: str, tools: ResearchTools, stop: Event) -> None:
    started = time.monotonic()
    kind = TaskKind.RESEARCH_CHAT
    deadline = started+POLICIES[kind].seconds
    approval_started = None
    memory_versions = {}
    task=host.rows('SELECT * FROM research_tasks WHERE id=?',(tid,))[0];sid=task['session_id']
    intent = Intent.classify(task['question'])
    scoped_material = bool(tools.document_id or tools.selected)
    review = bool(scoped_material and not (intent.capability or intent.changes or intent.bibliography)
                  and review_requested(task['question']))
    request = json.loads(task['request_json'])
    limits = request.get('budget') or defaults()
    context_cap, output_cap = model_limits(config)
    input_limit = min(limits['input_tokens'], context_cap-64) if context_cap else limits['input_tokens']
    prefix = 'paper_' if review else ''
    budget = Budget(max_turns=limits[prefix+'model_calls'], max_calls=limits[prefix+'tool_calls'],
                    total_input=limits['total_input_tokens'], per_output=min(limits['output_tokens'],output_cap or limits['output_tokens']),
                    total_output=limits['total_output_tokens'])
    answer_retry = False
    def current():
        paused = time.monotonic()-approval_started if approval_started is not None else 0
        check_current(host, task, tools, config, stop, deadline+paused, memory_versions)
    tools.retrieval_check = current
    def text_delta(text):
        current()
        if not review and not answer_retry:
            host.recorder.delta(tid,text,stop)
    binding=None
    try:
        if tools.selected and not host.mcp:
            raise ProbeError('MCP_DISCONNECTED')
        if tid in host.mcp_tasks:
            try:
                binding = host.mcp.bind(tools, stop, deadline)
            except ProbeError as error:
                if tools.selected or error.code not in ('MCP_DISCONNECTED', 'MCP_PROTOCOL', 'MCP_TIMEOUT'):
                    raise
                with host.db.write() as conn:
                    current()
                    host.mcp_tasks.discard(tid)
                    host.event(conn, sid, tid, 'mcp_fallback', {'code':error.code})
        web = WebTask(host.web,sid,tid,current,automatic_key=getattr(tools,'automatic_web_key',None),snapshot=request.get('web_grants'),
                      ready=lambda: not ((tools.selected or tools.document_id) and intent.bibliography)
                      or any(source['kind']=='document' for source in tools.sources))
        messages, memory_versions = build_context(host, task, tools, current, intent=intent,
                                                  services=web.enabled_providers(),history_turns=limits['history_turns'])
        register_tools(host, tools, tid, current)
        if not intent.capability:
            web.register(tools.registry)
        options = host.execution
        route = ToolRoute(task['question'],scoped_material,web.versions,options)
        if not intent.capability:
            route.register(tools.registry)
        schemas, validators = tools.schemas(), tools.validators
        executor = Executor(tools, host.recorder, budget, web)
        no_progress = 0
        synthesize = False
        review_retry = False
        review_draft = ''
        read_original = False

        def effective():
            if budget.first_effective_ms is None:
                budget.first_effective_ms=round((time.monotonic()-started)*1000,2)

        def progress():
            with host.db.write() as conn:
                current()
                conn.execute("UPDATE research_tasks SET usage_json=? WHERE id=? AND status='running'",
                             (json.dumps(budget.snapshot()),tid))
                host.event(conn,sid,tid,'agent_progress',{
                    'round':budget.turns,'remaining_turns':budget.max_turns-budget.turns,
                    'remaining_calls':budget.max_calls-budget.calls})
        for ordinal in range(budget.max_turns):
            current()
            trim_tools(messages, optimized=options.compression)
            outgoing = route.focus_context(messages)
            eligible = [schema for schema in schemas if schema['function']['name'] not in web.versions
                        or web.active(schema['function']['name'])]
            routed = route.schemas(eligible)
            reserve = 2 if budget.max_turns>=3 else 1
            if budget.calls==budget.max_calls or (review and ordinal>=budget.max_turns-reserve):
                synthesize = True
            active = [] if synthesize else budget.active(intent.grants(routed,tools.selected or tools.document_id),ordinal)
            limit = input_limit
            try:
                allowance = budget.allowance(outgoing,active if options.routing or synthesize else schemas,limit)
            except ProbeError as error:
                if error.code!='TOKEN_BUDGET_EXCEEDED' or not any(m['role']=='tool' for m in messages):
                    raise
                # Keep matched tool messages and source IDs. Only bulky result text is reduced.
                trim_tools(messages, optimized=True, aggressive=True)
                outgoing = route.focus_context(messages)
                synthesize,active = True,[]
                allowance = budget.allowance(outgoing,active,limit)
            instruction = REVIEW_GUIDANCE if review else ''
            if synthesize:
                instruction += '已结束取证。用现有证据完成正文，说明证据缺口或尚未完成的操作。'
            body_before_turn=host.rows('SELECT body_md FROM research_tasks WHERE id=?',(tid,))[0]['body_md']
            try:
                message,calls,usage = model_turn(host.turn_fn,config,key,outgoing,
                    active,validators,stop,deadline,allowance,text_delta,ordinal,budget,
                    changes=intent.changes,kind=kind,instruction=instruction)
            except ProbeError as error:
                if error.details:
                    error.details['round'] = ordinal + 1
                raise
            current()
            budget.charge(usage,message)
            if not calls:
                body=message.get('content') or ''
                final=body.strip();body_truncated=False
                if len(final)>32000:
                    final=final[:31880]+'\n\n[回复过长，末尾已截断]';body_truncated=True
                prior='' if review or answer_retry else body_before_turn.rstrip()
                if prior:
                    room=32000-len(final)-2
                    combined=(prior[-room:].lstrip()+'\n\n'+final).strip() if room>0 else final
                else:combined=final
                if options.compression:
                    combined = normalize_source_labels(combined,tools.sources)
                combined=combined[:32000]
                invalid = (any(not 1<=int(n)<=len(tools.sources) for n in re.findall(r'\[S(\d+)\]',combined)) or
                           any(not 1<=int(n)<=len(web.sources) for n in re.findall(r'\[W(\d+)\]',combined)))
                if review:
                    issues = review_issues(combined,read_original)
                    if invalid:
                        issues.append('存在未在本轮注册的引用编号')
                    if issues:
                        progress()
                        if review_retry or ordinal==budget.max_turns-1:
                            host.recorder.delta(tid,combined or review_draft,stop)
                            raise ProbeError('INVALID_CITATION' if invalid else 'INCOMPLETE_DOCUMENT_REVIEW')
                        review_retry = True
                        review_draft = combined
                        if combined:
                            messages.append(message)
                        messages.append({'role':'user','content':'请继续完成刚才的整篇论文梳理。'+'；'.join(issues)+'。重新提交完整正文。'})
                        synthesize = synthesize or read_original
                        continue
                elif invalid or not final:
                    code = 'INVALID_CITATION' if invalid else 'EMPTY_RESPONSE'
                    if (answer_retry or intent.changes or not (tools.sources or web.sources)
                            or ordinal+1>=budget.max_turns):
                        raise ProbeError(code)
                    answer_retry = synthesize = True
                    if final:
                        messages.append(message)
                    feedback = '上一稿含无效的来源编号。' if invalid else '上一轮没有回答正文。'
                    messages.append({'role':'user','content':feedback+'请仅使用本轮已核对的来源，重新提交完整回答。'})
                    progress()
                    continue
                effective()
                host.recorder.complete(sid,tid,current,combined,tools.sources,budget,body_truncated)
                return
            over_budget = budget.calls+len(calls)>budget.max_calls
            signatures = [executor.signature(call) for call in calls] if review else []
            repeated_read = review and (all(not call.fault and signature in executor.seen for call,signature in zip(calls,signatures))
                                        or any(executor.repeats.get(signature,0)>=2 for signature in signatures))
            if repeated_read or (over_budget and ordinal+1<budget.max_turns):
                # The proposed exchange never ran; don't send an assistant tool call without its result.
                synthesize = read_original or bool(tools.sources or web.sources) or synthesize or ordinal>=budget.max_turns-3
                if not synthesize:
                    messages.append({'role':'user','content':f'上批工具请求未执行。剩余 {budget.max_calls-budget.calls} 次，请读取少量尚未核对的代表片段。'})
                progress()
                continue
            if over_budget:
                raise ProbeError('TOOL_LIMIT_EXCEEDED')
            messages.append(message)
            if any(call.name in web.versions and not call.fault for call in calls):
                approval_started = time.monotonic()
                try:
                    web.prepare(calls,stop)
                finally:
                    paused = time.monotonic()-approval_started
                    deadline += paused
                    if binding:
                        binding.deadline += paused
                    approval_started = None
            replay_only = True
            for call,result in execute_turn(executor,calls,current,options):
                messages.append(result.message(call.id))
                if review and result.status=='ok':
                    read_original |= bool((call.name=='read_document' and result.data.get('items')) or
                                          (call.name=='read_local' and result.data.get('kind')=='document'))
                replay_only &= bool(result.data.get('repeat'))
                if result.status=='ok' and not result.data.get('repeat') and result.data.get('state') not in ('unavailable','empty'):
                    effective()
            if options.routing or options.parallel or options.compression:
                progress()
                no_progress = no_progress+1 if replay_only else 0
                if no_progress>=2 and len(calls)>1:
                    raise ProbeError('REPEATED_TOOL_CALL')
        raise ProbeError('TURN_LIMIT_EXCEEDED')
    except (ProbeError,HTTPException) as error:
        host.fail(tid,sid,getattr(error,'code',None) or 'CONTEXT_CHANGED',getattr(error,'details',None))
    except Exception:
        host.fail(tid,sid,'RESEARCH_FAILED')
    finally:
        if binding:binding.close()
        with host.db.lock:
            host.mcp_tasks.discard(tid)
            host.stops.pop(tid,None)
