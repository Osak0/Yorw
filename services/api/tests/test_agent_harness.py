import shutil
from pathlib import Path
from types import SimpleNamespace

import pytest

from yorw_api.agent.policy import Budget, authorize, MAX_TURNS, MAX_CALLS, TASK_SECONDS, MAX_CORRECTIONS
from yorw_api.mcp_integration import verify_tools, DEFINITIONS
from yorw_api.providers import ProbeError
from yorw_api.storage.database import Database
from yorw_api.storage.workspace import Workspace
from yorw_api.tool_registry import ToolRegistry, ToolSpec


def test_schema31_upgrade(tmp_path):
    migrations = tmp_path/'sql'
    migrations.mkdir()
    for file in (Path(__file__).parents[1]/'src/yorw_api/migrations').glob('*.sql'):
        if int(file.name[:3])<=31:
            shutil.copyfile(file,migrations/file.name)
    workspace = Workspace(tmp_path/'old')
    db = Database(workspace,migrations)
    identity = db.workspace_info()['workspace_id']
    db.close()
    db = Database(workspace)
    try:
        assert db.version == 40
        assert db.workspace_info()['workspace_id']==identity
        assert db.connection.execute('SELECT mcp_enabled FROM workspace_meta').fetchone()[0]==1
        assert list((workspace.root/'backups').glob('*.sqlite3'))
    finally:
        db.close()


def test_collision_and_selection_policy():
    registry = ToolRegistry()
    original = registry.register(ToolSpec('read_local','',{},'source',dict,dict))
    mcp = ToolSpec('read_local','',{},'source',dict,dict,'mcp','selected')
    with pytest.raises(ValueError,match='DUPLICATE_TOOL'):
        registry.register(mcp)
    assert registry.get('read_local') is original
    with pytest.raises(ProbeError):
        authorize(original,True)
    with pytest.raises(ProbeError):
        authorize(mcp,False)
    listed = [SimpleNamespace(name=k,inputSchema=v[1]) for k,v in DEFINITIONS.items()]
    verify_tools(listed)
    with pytest.raises(ProbeError):
        verify_tools(listed+listed[:1])


def test_budget_reserves_and_usage():
    assert (MAX_TURNS,MAX_CALLS,TASK_SECONDS,MAX_CORRECTIONS)==(10,24,180,2)
    budget = Budget()
    schemas = [{'function':{'name':name}} for name in ('read_local','propose_changes')]
    assert budget.active(schemas,7)==schemas
    assert budget.active(schemas,8)==schemas[1:]
    assert budget.active(schemas,9)==[]
    assert budget.allowance([],schemas,24000)==4000
    budget.charge({'prompt_tokens':50,'completion_tokens':70},{})
    assert (budget.inputs,budget.outputs)==(50,70)
    with pytest.raises(ProbeError):
        budget.charge({'completion_tokens':12000},{})
