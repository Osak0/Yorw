"""Workspace research budget defaults and versioned overrides."""

import json

from fastapi import HTTPException
from pydantic import BaseModel, ConfigDict, Field

from ..model_limits import model_limits


DEFAULT_HISTORY_TURNS = 3


class Overrides(BaseModel):
    model_config = ConfigDict(extra='forbid')

    model_calls: int | None = Field(None, ge=1, le=30, strict=True)
    paper_model_calls: int | None = Field(None, ge=1, le=30, strict=True)
    tool_calls: int | None = Field(None, ge=0, le=96, strict=True)
    paper_tool_calls: int | None = Field(None, ge=0, le=96, strict=True)
    history_turns: int | None = Field(None, ge=0, le=20, strict=True)
    input_tokens: int | None = Field(None, ge=4000, le=128000, strict=True)
    total_input_tokens: int | None = Field(None, ge=4000, le=640000, strict=True)
    output_tokens: int | None = Field(None, ge=256, le=8192, strict=True)
    total_output_tokens: int | None = Field(None, ge=256, le=48000, strict=True)


class BudgetEdit(BaseModel):
    model_config = ConfigDict(extra='forbid')

    version: int = Field(ge=1, strict=True)
    overrides: Overrides


def defaults():
    return {'model_calls':30,'paper_model_calls':30,'tool_calls':96,'paper_tool_calls':96,
            'history_turns':DEFAULT_HISTORY_TURNS,'input_tokens':128000,'total_input_tokens':640000,
            'output_tokens':8192,'total_output_tokens':48000}


def effective(state, config):
    limits = dict(state['defaults'])
    context, output = model_limits(config)
    overrides = state['overrides']
    turns = max(overrides.get(key, limits[key]) for key in ('model_calls', 'paper_model_calls'))
    if context:
        limits.update(input_tokens=context, total_input_tokens=context*turns)
    if output:
        limits.update(output_tokens=output, total_output_tokens=output*turns)
    return {**limits, **overrides}


def settings(host):
    with host.db.lock:
        row = host.rows('SELECT overrides_json,version FROM research_budget_preferences WHERE singleton=1')[0]
        return {'version':row['version'],'overrides':json.loads(row['overrides_json']),'defaults':defaults()}


def save(host, edit):
    overrides = edit.overrides.model_dump(exclude_none=True)
    with host.db.write() as conn:
        updated = conn.execute('UPDATE research_budget_preferences SET overrides_json=?,version=version+1 '
                               'WHERE singleton=1 AND version=?',(json.dumps(overrides),edit.version))
        if not updated.rowcount:
            raise HTTPException(409,detail='BUDGET_SETTINGS_CHANGED')
        return settings(host)
