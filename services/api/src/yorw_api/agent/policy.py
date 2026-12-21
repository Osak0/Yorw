import json
from ..providers import ProbeError
from ..model_transport import check

MAX_TURNS = 10
MAX_CALLS = 24
MAX_CORRECTIONS = 2
TASK_SECONDS = 180


def authorize(spec, selected):
    if (spec.transport, spec.permission)==('mcp','web'):
        allowed = True  # WebTask checks per-service settings and the exact one-shot grant.
    elif selected:
        allowed = ((spec.transport, spec.permission)==('mcp','selected') or
                   (spec.transport, spec.permission, spec.name)==('native','preview','propose_changes'))
    else:
        allowed = ((spec.transport == 'mcp' and spec.permission in ('read','web')) or
                   (spec.transport == 'native' and spec.permission in ('read','preview','memory')))
    if not allowed:
        raise ProbeError('OUT_OF_SCOPE')


def check_current(host, task, tools, config, stop, deadline, memory_versions):
    sid, tid = task['session_id'], task['id']
    check(stop,deadline)
    if host.closing.is_set():raise ProbeError('INTERRUPTED')
    session=host.session(sid)
    # Only a real scope change invalidates a running snapshot; renaming or
    # moving the session between partitions must not interrupt the task.
    if session['scope']!=json.loads(task['scope_json']):raise ProbeError('CONTEXT_CHANGED')
    rows=host.rows('SELECT version FROM model_profiles WHERE id=?',(config['id'],))
    if not rows or rows[0]['version']!=config['version']:raise ProbeError('CONFIG_CONFLICT')
    tools.check()
    row=host.rows('SELECT status FROM research_tasks WHERE id=?',(tid,))
    if not row or row[0]['status']!='running':raise ProbeError('MEMORY_CHANGED')
    if host.memory and any(host.memory.state_no_write(k)['content_version']!=v for k,v in memory_versions.items()):raise ProbeError('MEMORY_CHANGED')


def estimate_tokens(value):
    # No tokenizer is available here; UTF-8 bytes / 3 is a conservative
    # upper bound for Chinese text and still bounds plain ASCII JSON.
    return len(json.dumps(value,ensure_ascii=False).encode())//3+1

class Budget:
    def __init__(self, *, max_turns=MAX_TURNS, max_calls=MAX_CALLS, total_input=None,
                 per_output=4000, total_output=12000):
        self.max_turns, self.max_calls = max_turns, max_calls
        self.total_input, self.per_output, self.total_output = total_input, per_output, total_output
        self.turns = self.inputs = self.outputs = self.calls = self.corrections = 0
        self.first_effective_ms = None

    def allowance(self, messages, schemas, limit):
        self.estimate = estimate_tokens({'messages':messages,'tools':schemas}) + 256
        self.total_limit = self.total_input if self.total_input is not None else max(120000, limit*5)
        remaining = min(self.per_output, self.total_output-self.outputs)
        if self.estimate>limit or self.inputs+self.estimate>self.total_limit or remaining<=0:
            raise ProbeError('TOKEN_BUDGET_EXCEEDED')
        return remaining

    def charge(self, usage, message):
        self.turns += 1
        self.inputs += int((usage or {}).get('prompt_tokens') or 0) or self.estimate
        self.outputs += int((usage or {}).get('completion_tokens') or 0) or estimate_tokens(message)
        if self.inputs>self.total_limit or self.outputs>self.total_output:
            raise ProbeError('TOKEN_BUDGET_EXCEEDED')

    def snapshot(self):
        return {'turns':self.turns,'tool_calls':self.calls,'corrections':self.corrections,
                'input_estimate':self.inputs,'output_estimate':self.outputs,
                'first_effective_ms':self.first_effective_ms}

    def active(self, schemas, ordinal):
        if ordinal < self.max_turns-2 or (self.max_turns==2 and ordinal==0):
            return schemas
        if ordinal == self.max_turns-2:
            return [s for s in schemas if s['function']['name']=='propose_changes']
        return []
