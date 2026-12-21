import json
import time
from dataclasses import dataclass
from fastapi import HTTPException
from ..providers import ProbeError
from ..tool_errors import ToolFault
from ..tool_protocol import ToolCall
from .policy import authorize, MAX_CORRECTIONS
from .tool_result import encode


@dataclass(frozen=True)
class ToolResult:
    status: str
    data: dict
    error: ToolFault | None
    execution: dict

    def message(self, call_id):
        return {'role':'tool','tool_call_id':call_id,'content':encode(self.data)}


class Executor:
    def __init__(self, tools, recorder, budget, web=None):
        self.tools, self.recorder, self.budget = tools, recorder, budget
        self.web = web
        self.seen, self.failed, self.repeats = {}, {}, {}

    @staticmethod
    def signature(call):
        raw=call.arguments if call.arguments else (call.value if isinstance(call.value,dict) else {})
        return call.name,json.dumps(raw,sort_keys=True,ensure_ascii=False,default=str)

    def prepare_read(self,call):
        started=time.perf_counter_ns()
        spec=self.tools.registry.get(call.name)
        authorize(spec,self.tools.selected)
        result=self.tools.execute(call.name,call.value)
        return result,(time.perf_counter_ns()-started)/1_000_000

    def execute(self, call: ToolCall, *, prepare=None) -> ToolResult:
        tools, budget = self.tools, self.budget
        seen, failed, repeats = self.seen, self.failed, self.repeats
        spec = tools.registry.get(call.name)
        started = time.perf_counter_ns()
        elapsed = None

        def finish(status, result=None, fault=None):
            data = result or (fault.result(call.name) if fault else {})
            execution = {
                'transport':spec.transport, 'permission':spec.permission,
                'elapsed_ms':elapsed if elapsed is not None else (time.perf_counter_ns()-started)/1_000_000,
                'pagination':{k:data[k] for k in ('page','page_size','next','next_page','has_more') if k in data},
                'truncated':bool(data.get('truncated') or data.get('items_truncated')),
                'citations':([row['citation'] for row in data.get('items',[]) if 'citation' in row]
                             if call.name in ('lookup_doi','search_papers') else [citation] if (citation:=data.get('citation') or (data.get('source') or {}).get('citation')) else []),
                'replayed':bool(data.get('repeat'))
            }
            self.recorder.record_tool(tools.session_id,tools.task_id,call,status,result,fault,
                                      sources=tools.sources,execution=execution)
            return ToolResult(status,data,fault,execution)

        budget.calls += 1
        signature=self.signature(call)
        if budget.calls>budget.max_calls:raise ProbeError('TOOL_LIMIT_EXCEEDED')
        fault,result,status=call.fault,None,'error' if call.fault else 'ok'
        if signature in failed:
            if failed[signature] in ('INVALID_TOOL_ARGUMENTS','INVALID_ARGUMENT'):
                # Broken arguments are the model's own output error: let it
                # resend the same call within the correction limit instead
                # of failing a task whose formal work may already be done.
                fault=ToolFault(failed[signature],field='arguments',
                                expected='a complete JSON object containing only the declared fields',
                                message='相同参数仍不合法；请重新发送合法 JSON，或改用更小的调用。')
            else:
                # Repeating a business failure cannot help: stop.
                finish('blocked',fault=ToolFault('REPEATED_TOOL_CALL',correctable=False))
                raise ProbeError('REPEATED_TOOL_CALL')
        if spec.permission!='web' and fault is None and signature in seen:
            # An identical successful call already ran. Replay its summary
            # instead of spending a correction or stopping; a third repeat
            # means the model is looping.
            repeats[signature]=repeats.get(signature,0)+1
            if repeats[signature]>2:
                finish('blocked',fault=ToolFault('REPEATED_TOOL_CALL',correctable=False))
                raise ProbeError('REPEATED_TOOL_CALL')
            result={'repeat':True,
                    'note':'这是同一调用的已有结果摘要，请直接使用并继续下一步，不要重复调用。',
                    'summary':self.recorder.result_summary(call.name,seen[signature])}
            return finish('ok',result)
        if fault is None:
            try:
                authorize(spec, tools.selected)
                if spec.permission=='web':
                    result=self.web.execute(call)
                    result['result_type']=spec.result_kind
                elif prepare:
                    result,elapsed=prepare(call)
                else:
                    result=tools.execute(call.name,call.value)
            except ToolFault as error:fault,status=error,'error'
            except ProbeError as error:
                finish('error',fault=ToolFault(error.code,correctable=False))
                raise
            except HTTPException as error:
                code=str(error.detail)
                finish('error',fault=ToolFault(code,correctable=False))
                raise ProbeError(code) from None
        if fault is not None:
            if not fault.correctable:
                finish('error',fault=fault)
                raise ProbeError(fault.code)
            if budget.corrections>=MAX_CORRECTIONS:
                finish('blocked',fault=ToolFault('CORRECTION_LIMIT_EXCEEDED',correctable=False))
                raise ProbeError('CORRECTION_LIMIT_EXCEEDED')
            budget.corrections+=1;status='error';result=fault.result(call.name);failed[signature]=fault.code
        elif spec.permission!='web':
            seen[signature]=result
        return finish(status,result,fault)
