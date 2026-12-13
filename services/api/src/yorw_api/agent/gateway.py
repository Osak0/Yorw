from ..providers import ProbeError
from ..tool_protocol import ToolCall
from .policy import MAX_TURNS, MAX_CALLS


def model_turn(turn_fn, config, key, messages, active_schemas, validators, stop, deadline,
               allowance, text_delta, ordinal, count):
    guidance={'role':'system','content':f'本任务剩余 {MAX_TURNS-ordinal} 轮、{MAX_CALLS-count} 次工具。独立读取尽量同轮发起；只用返回的真实 ID，不猜测专题 ID。创建请求在材料足够时立即生成方案，不必全文逐页读尽。'+('现在停止资料浏览；依据已核对资料生成用户请求的方案，不足的部分说明缺失。' if ordinal==MAX_TURNS-2 else '最后一轮请总结真实结果及未完成部分，不再调用工具。' if ordinal==MAX_TURNS-1 else '')}
    turn_messages=[{**messages[0], 'content':messages[0]['content']+'\n'+guidance['content']},*messages[1:]]
    message,calls,usage=turn_fn(config,key,turn_messages,active_schemas,validators,stop,deadline,allowance,on_text=text_delta)
    allowed = {s['function']['name'] for s in active_schemas}
    normalized = [c if isinstance(c,ToolCall) else ToolCall(c[0],c[1],{},c[2],None) for c in calls]
    if any(c.name not in allowed for c in normalized):
        raise ProbeError('INVALID_TOOL_CALL')
    return message, normalized, usage
