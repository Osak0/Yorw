from uuid import uuid4
import re
import json
from fastapi import HTTPException
from pydantic import ValidationError
from ..providers import ProbeError
from ..tool_registry import ToolSpec
from ..tool_errors import ToolFault

OPERATION_SCHEMA={
    'type':'object',
    'properties':{
        'key':{'type':'string','pattern':r'^[a-zA-Z][a-zA-Z0-9_]{0,39}$'},
        'action':{'type':'string','enum':['create_topic','create_note','append_note','rewrite_note','link','unlink']},
        'title':{'type':'string','maxLength':120},
        'body_md':{'type':'string','maxLength':50000},
        'owner':{'type':'string','maxLength':80,'description':'Topic UUID or $prior_key for create_topic/create_note'},
        'target':{'type':'string','maxLength':80,'description':'Existing note UUID for append_note/rewrite_note'},
        'first_kind':{'type':'string','enum':['document','topic']},
        'first':{'type':'string','maxLength':80},
        'second_kind':{'type':'string','enum':['document','topic']},
        'second':{'type':'string','maxLength':80},
        'reason':{'type':'string','minLength':1,'maxLength':500},
        'recommended':{'type':'boolean','description':'True only for an extra suggestion the user did not explicitly request; those start unselected.'},
        'first_version':{'type':'integer','minimum':1},
        'second_version':{'type':'integer','minimum':1},
        'target_version':{'type':'integer','minimum':1},
    },
    'required':['key','action','reason'],
    'additionalProperties':False,
}


def register_tools(host, tools, tid, current):
    restricted = bool(tools.selected or tools.document_id)
    from ..collaboration import Collaboration, FolderDependency, Operation, Preview
    def validate_proposal(value):
        def fail(field,expected):raise ToolFault('INVALID_ARGUMENT',field=field,expected=expected)
        if not isinstance(value,dict):fail('arguments','a JSON object')
        if set(value)-{'operations','dependencies'}:fail('arguments','only operations and dependencies')
        operations=value.get('operations')
        if isinstance(operations,str):
            try:operations=json.loads(operations)
            except (ValueError,TypeError):fail('operations','an array of operation objects')
        if not isinstance(operations,list) or not 1<=len(operations)<=20:
            fail('operations','1-20 operation objects')
        normalized=[]
        for index,operation in enumerate(operations):
            if not isinstance(operation,dict):fail(f'operations[{index}]','an operation object')
            if any(re.search(r'\[W\d+\]',str(operation.get(field,''))) for field in ('reason','body_md','title')):
                fail(f'operations[{index}]','web citations are only supported in research replies')
            try:normalized.append(Operation(**operation))
            except ValidationError as error:
                detail=error.errors()[0]
                field='.'.join(str(part) for part in detail['loc'])
                fail(f'operations[{index}].{field}',str(detail['msg'])[:200])
        dependencies=value.get('dependencies',[])
        if not isinstance(dependencies,list) or len(dependencies)>20:
            fail('dependencies','0-20 folder dependencies')
        normalized_dependencies=[]
        for index,dependency in enumerate(dependencies):
            if not isinstance(dependency,dict):fail(f'dependencies[{index}]','an object with folder_id')
            try:normalized_dependencies.append(FolderDependency(**dependency))
            except ValidationError:fail(f'dependencies[{index}].folder_id','UUID')
        return {'operations':normalized,'dependencies':normalized_dependencies}
    def propose(value):
        try:
            if restricted:
                current()
            proposal=Collaboration(host.library).preview(Preview(request_id=uuid4(),task_id=tid,
                operations=value['operations'],dependencies=value['dependencies']),sources=tools.sources)
        except HTTPException as error:
            code=str(error.detail)
            if code in ('MATERIAL_CHANGED','SOURCE_UNAVAILABLE','PROPOSAL_STALE','CONTEXT_CHANGED','MEMORY_CHANGED'):
                raise ProbeError(code) from None
            if restricted:
                raise ToolFault(code,field='operations',expected='create_topic then link each read document UUID (first) to $topic_key (second); cite only matching read_local evidence in reasons, no folders') from None
            raise ToolFault(code,field='operations',expected='valid in-scope operations and dependency references') from None
        return {'proposal_id':proposal['id'],'status':'pending',
                'dependencies':proposal['dependencies'],
                'operations':[{'key':o['key'],'action':o['action'],'depends_on':o['depends_on']} for o in proposal['operations']],
                'message':'仅已生成预览，正式资料未修改，等待用户选择采纳。'}
    tools.registry.register(ToolSpec('propose_changes',
        'Preview groups only. Each create_topic needs key/title/reason and subsequent link operations with first=document UUID, second=$topic_key, reason citing that document.' if restricted else
        'Preview formal changes ONLY, never apply. operations is an array of typed operation objects. Each operation has a unique key, action and reason. create_topic: title, optional owner (parent topic UUID or $prior_key); create_note: title, body_md, owner (topic UUID or $prior_key); append_note/rewrite_note: target (exact note UUID), body_md; link/unlink: first_kind and second_kind (document/topic), first and second UUIDs or $prior_key, optional versions. Mark operations the user explicitly requested as recommended=false; mark extra suggestions as recommended=true so they start unselected. References must use existing scoped IDs or earlier create operations. Body citations only from read_local. Optional dependencies lists folders whose complete current members the proposal relies on; membership, name or path changes require a new preview. User must select and adopt; a preview is not a formal object.',
        {'type':'object','properties':{'operations':{'type':'array','minItems':1,'maxItems':20,'items':OPERATION_SCHEMA},
                                       'dependencies':{'type':'array','maxItems':20,'items':{'type':'object','properties':{'folder_id':{'type':'string'}},'required':['folder_id'],'additionalProperties':False}}},
         'required':['operations'],'additionalProperties':False},
        'proposal',validate_proposal,propose,permission='preview'))
    if host.memory and not restricted:
        tools.registry.register(ToolSpec('search_research_history',
            'Search relevant prior research activity. Results are unverified historical context, not paper evidence.',
            {'type':'object','properties':{'query':{'type':'string'}},'required':['query'],'additionalProperties':False},
            'memory_history',validate=lambda value:tools.validate('search_local',value),
            execute=lambda value:host.memory.search(tools.scope,value['query']),permission='memory'))
    if restricted:
        spec = tools.registry.get('propose_changes')
        parameters = spec.parameters
        parameters['properties'].pop('dependencies')
        properties = {key: schema for key, schema in OPERATION_SCHEMA['properties'].items()
                      if key in ('key','title','first','second','first_kind','second_kind','reason','recommended')}
        properties['action'] = {'type':'string','enum':['create_topic','link']}
        properties['first_kind'] = {'type':'string','enum':['document']}
        properties['second_kind'] = {'type':'string','enum':['topic']}
        parameters['properties']['operations']['items'] = {**OPERATION_SCHEMA, 'properties':properties}
