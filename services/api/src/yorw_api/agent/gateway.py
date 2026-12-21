from ..providers import ProbeError
from ..tool_protocol import ToolCall
from .task_service import TaskKind, interactive


def model_turn(turn_fn, config, key, messages, active_schemas, validators, stop, deadline,
               allowance, text_delta, ordinal, budget, *, changes=False, kind=TaskKind.RESEARCH_CHAT,
               instruction=''):
    guidance = f'本任务剩余 {budget.max_turns-ordinal} 轮、{budget.max_calls-budget.calls} 次工具。只用返回的真实 ID。'
    if changes:
        guidance += '创建请求在材料足够时生成方案，不必全文逐页读尽。'
        if ordinal == budget.max_turns-2:
            guidance += '现在停止资料浏览；按已核对的资料生成所需方案，说明证据缺口。'
    if ordinal>=budget.max_turns-2:
        guidance += '剩余工具有限，请依据已核对的资料总结，说明未完成部分。'
    if instruction:
        guidance += '\n'+instruction
    turn_messages=[{**messages[0], 'content':messages[0]['content']+'\n'+guidance},*messages[1:]]
    message,calls,usage=interactive(kind,turn_fn,config,key,turn_messages,active_schemas,validators,stop,deadline,allowance,text_delta)
    allowed = {s['function']['name'] for s in active_schemas}
    normalized = [c if isinstance(c,ToolCall) else ToolCall(c[0],c[1],{},c[2],None) for c in calls]
    if any(c.name not in allowed for c in normalized):
        raise ProbeError('INVALID_TOOL_CALL')
    return message, normalized, usage
