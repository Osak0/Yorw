"""Conservative tool routing and bounded parallel read preparation."""
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
import re

from ..providers import ProbeError
from ..tool_registry import ToolSpec

EXPAND = 'expand_research_tools'
READ_TOOLS = frozenset({'search_local','read_local','read_document','inspect_document','search_library'})
INDEPENDENT_READS = frozenset({'read_document','inspect_document','inspect_topic','inspect_scope',
                              'inspect_workspace','browse_library','browse_garden','search_library','find_relations'})
TRANSIENT_READ_ERRORS = frozenset({'MCP_DISCONNECTED','NETWORK_ERROR'})
FILE = re.compile(r'\.(?:txt|md|pdf|docx?)(?=[\s》」"。，、；！？]|$)',re.I)


@dataclass(frozen=True)
class ExecutionOptions:
    routing: bool = True
    parallel: bool = True
    compression: bool = True


BASELINE = ExecutionOptions(False,False,False)
DEFAULT = ExecutionOptions()


class ToolRoute:
    def __init__(self,question,selected,web,options):
        self.mode = 'full'
        if not options.routing or selected or web:
            return
        if re.search(r'^(?:请)?直接(?:回复|回答|确认).*(?:暂不查|先问|无需查)',question):
            self.mode = 'direct'
        elif (FILE.search(question) and re.search(r'查阅|阅读|回读|核对|引用|比较',question)
              and not re.search('整理|预览|笔记|专题|目录|历史|联网|搜索网页|改写|写入',question)):
            self.mode = 'reading'

    def register(self,registry):
        if self.mode=='full':
            return
        from ..tool_errors import ToolFault
        def validate(args):
            if args!={}:
                raise ToolFault('INVALID_ARGUMENT',field='arguments',expected='{}')
            return {}
        def expand(_):
            self.mode='full'
            return {'state':'ok','message':'下一轮可使用本任务获准的完整工具。'}
        registry.register(ToolSpec(EXPAND,'Load the full scoped tool list if the focused tools cannot handle the user request.',
            {'type':'object','properties':{},'additionalProperties':False},'tool_list',validate,expand))

    def schemas(self,schemas):
        if self.mode=='full':
            return [s for s in schemas if s['function']['name']!=EXPAND]
        allowed = READ_TOOLS|{EXPAND} if self.mode=='reading' else {EXPAND}
        return [s for s in schemas if s['function']['name'] in allowed]

    def focus_context(self,messages):
        if self.mode=='full':
            return messages
        return [m for m in messages if not (m['role']=='system' and
            m['content'].startswith('[当前可见 Storage 与 Garden 结构'))]


def execute_turn(executor,calls,current,options):
    """Compute independent reads concurrently, then publish results in model order."""
    if not options.parallel:
        for call in calls:
            current()
            yield call,executor.execute(call)
        return
    counts = Counter(executor.signature(call) for call in calls)

    def eligible(call):
        signature = executor.signature(call)
        return (not call.fault and call.name in INDEPENDENT_READS and counts[signature]==1
                and signature not in executor.seen and signature not in executor.failed)

    index = 0
    while index<len(calls):
        current()
        if not eligible(calls[index]):
            call = calls[index]
            index += 1
            yield call,executor.execute(call)
            continue
        end = index+1
        while end<min(index+3,len(calls)) and eligible(calls[end]):
            end += 1
        group = calls[index:end]
        index = end

        def prepared(call):
            current()
            try:
                return executor.prepare_read(call)
            except ProbeError as error:
                if error.code not in TRANSIENT_READ_ERRORS:
                    raise
                current()
                return executor.prepare_read(call)

        if len(group)==1:
            call=group[0]
            yield call,executor.execute(call,prepare=prepared)
            continue
        with ThreadPoolExecutor(max_workers=len(group),thread_name_prefix='agent-read') as pool:
            work = [(call,pool.submit(prepared,call)) for call in group]
            for call,future in work:
                current()
                yield call,executor.execute(call,prepare=lambda _:future.result())


def normalize_source_labels(body, sources):
    """Make an explicit quoted source label clickable when its identity is exact."""
    for source in sources:
        title, text, citation = (source.get(key) for key in ('title','text','citation'))
        if not all(isinstance(item,str) and item.strip() for item in (title,text,citation)):
            continue
        if text.strip() not in body or not re.fullmatch(r'S[1-9]\d*',citation):
            continue
        label = re.compile(
            r'(^[ \t]*(?:[-*][ \t]+)?(?:\*\*)?原文(?:引用|来源)(?:\*\*)?[ \t]*[（(][ \t]*)'
            + re.escape(citation)
            + r'(?=[ \t]*[,，、][ \t]*(?:《'+re.escape(title)+r'》|'+re.escape(title)+r')(?=[，,。 \t）)]))',
            re.M)
        body = label.sub(lambda match:match[1]+'['+citation+']',body)
    return body
