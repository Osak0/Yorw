"""Shared execution policy for interactive and restricted model tasks."""
from dataclasses import dataclass
from enum import StrEnum
import json
import time

from ..model_gateway import FINISH_ERRORS, request_for, response_for, stream_choices
from ..model_limits import model_limits
from ..providers import ProbeError


class TaskKind(StrEnum):
    RESEARCH_CHAT='research_chat'
    DOCUMENT_CHAT='document_chat'
    LEGACY_CHAT='legacy_chat'
    TOPIC_DRAFT='topic_draft'
    DOCUMENT_ENRICHMENT='document_enrichment'
    MEMORY_COMPRESSION='memory_compression'
    HISTORY_SUMMARY='history_summary'
    QUERY_REWRITE='query_rewrite'
    EVIDENCE_RERANK='evidence_rerank'


@dataclass(frozen=True)
class TaskPolicy:
    profile: str
    context: str
    output: str
    seconds: int
    max_input_bytes: int
    max_output_tokens: int
    tools: bool = False


POLICIES = {
    TaskKind.RESEARCH_CHAT: TaskPolicy('research','scoped_research','answer',180,384_000,8192,True),
    TaskKind.DOCUMENT_CHAT: TaskPolicy('research','bound_document','answer',180,384_000,4000,True),
    TaskKind.LEGACY_CHAT: TaskPolicy('chat','provided_evidence','answer',180,100_000,4096),
    TaskKind.TOPIC_DRAFT: TaskPolicy('chat','provided_evidence','draft',180,384_000,8192),
    TaskKind.DOCUMENT_ENRICHMENT: TaskPolicy('chat','provided_document','json',180,384_000,4096),
    TaskKind.MEMORY_COMPRESSION: TaskPolicy('memory','provided_activity','json',60,32_000,1024),
    TaskKind.HISTORY_SUMMARY: TaskPolicy('chat','provided_dialogue','json',180,32_000,512),
    TaskKind.QUERY_REWRITE: TaskPolicy('chat','provided_dialogue','json',180,80_000,768),
    TaskKind.EVIDENCE_RERANK: TaskPolicy('chat','provided_candidates','json',180,384_000,2048),
}


def request_budget(kind, messages, max_tokens, schemas=()):
    policy=POLICIES[kind]
    if schemas and not policy.tools:
        raise ProbeError('OUT_OF_SCOPE')
    if len(json.dumps({'messages':messages,'tools':schemas},ensure_ascii=False).encode())>policy.max_input_bytes:
        raise ProbeError('TOKEN_BUDGET_EXCEEDED')
    return min(max_tokens,policy.max_output_tokens)


def interactive(kind, turn_fn, config, key, messages, schemas, validators, stop, deadline, max_tokens, on_text):
    policy=POLICIES[kind]
    if not policy.tools:
        raise ProbeError('OUT_OF_SCOPE')
    context, output=model_limits(config)
    if len(json.dumps({'messages':messages,'tools':schemas},ensure_ascii=False).encode())>(context*3 if context else policy.max_input_bytes):
        raise ProbeError('TOKEN_BUDGET_EXCEEDED')
    allowance=min(max_tokens,output or policy.max_output_tokens)
    return turn_fn(config,key,messages,schemas,validators,stop,deadline,allowance,on_text=on_text)


def restricted(kind, config, key, messages, max_tokens, *, stop=None, state=None):
    policy=POLICIES[kind]
    if policy.tools:
        raise ProbeError('OUT_OF_SCOPE')
    request=request_for(config,key,messages,stream=True,max_tokens=request_budget(kind,messages,max_tokens))
    deadline=time.monotonic()+policy.seconds
    reason=None
    with response_for(request,stop=stop,deadline=deadline,config=config) as response:
        for delta,finish,_ in stream_choices(response,stop,deadline):
            if reason is not None and (delta or finish):
                raise ProbeError('INVALID_RESPONSE')
            if delta.get('tool_calls'):
                raise ProbeError('UNSUPPORTED_TOOL_CALL')
            if delta.get('content') is not None:
                yield delta['content']
            if finish:
                reason=finish
                if state is not None:
                    state.finish_reason=finish if finish in FINISH_ERRORS or finish in ('stop','tool_calls') else 'unknown'
                if finish!='stop':
                    raise ProbeError(FINISH_ERRORS.get(finish,'UNSUPPORTED_TOOL_CALL' if finish=='tool_calls' else 'INVALID_RESPONSE'))
    if state is not None and reason is None:
        state.finish_reason='done'


def compress_memory(turn_fn, config, key, prompt, stop):
    kind=TaskKind.MEMORY_COMPRESSION
    policy=POLICIES[kind]
    max_tokens=request_budget(kind,prompt,policy.max_output_tokens)
    return turn_fn(config,key,prompt,[],{},stop,time.monotonic()+policy.seconds,max_tokens)
