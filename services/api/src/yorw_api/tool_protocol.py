"""Bounded assembly of OpenAI-compatible streamed tool requests.

Protocol damage (truncated arguments, missing/duplicate call IDs, unknown tools)
stops the turn. A complete, well-formed call whose business arguments are invalid
is returned with its own ToolFault so the caller can answer that tool_call_id and
let the model correct itself. No tool executes until its arguments are validated.
"""
import copy
import json
from dataclasses import dataclass
from .providers import ProbeError
from .tool_errors import ToolFault


@dataclass
class ToolCall:
    id: str
    name: str
    arguments: dict
    value: object | None
    fault: ToolFault | None = None


class ToolTurn:
    def __init__(self, max_calls=16, max_bytes=65536):
        self.max_calls = max_calls
        self.max_bytes = max_bytes
        self.message = {"role": "assistant", "content": ""}
        self.calls = {}
        self.size = 0
        self.finished = False

    def feed(self, delta):
        if self.finished or not isinstance(delta, dict):
            raise ProbeError("INVALID_TOOL_STREAM")
        self.size += len(json.dumps(delta, ensure_ascii=False).encode())
        if self.size > self.max_bytes:
            raise ProbeError("RESPONSE_TOO_LARGE")
        for key in ('content', 'reasoning_content'):
            value = delta.get(key)
            if value is not None:
                if not isinstance(value, str):
                    raise ProbeError('INVALID_TOOL_STREAM')
                self.message[key] = self.message.get(key, '') + value
        parts = delta.get("tool_calls") or []
        if not isinstance(parts, list):
            raise ProbeError("INVALID_TOOL_STREAM")
        for part in parts:
            if not isinstance(part, dict):
                raise ProbeError("INVALID_TOOL_STREAM")
            index = part.get("index")
            if type(index) is not int or not 0 <= index < self.max_calls:
                raise ProbeError("INVALID_TOOL_STREAM")
            call = self.calls.setdefault(index, {"id": "", "type": "function", "function": {"name": "", "arguments": ""}})
            if part.get("type", "function") != "function":
                raise ProbeError("UNSUPPORTED_TOOL_CALL")
            for field in ("id",):
                value = part.get(field)
                if value is not None:
                    if not isinstance(value, str):
                        raise ProbeError("INVALID_TOOL_STREAM")
                    call[field] += value
            function = part.get("function") or {}
            if not isinstance(function, dict):
                raise ProbeError("INVALID_TOOL_STREAM")
            for field in ("name", "arguments"):
                value = function.get(field)
                if value is not None:
                    if not isinstance(value, str):
                        raise ProbeError("INVALID_TOOL_STREAM")
                    call["function"][field] += value

    def finish(self, reason, validators):
        if self.finished:
            raise ProbeError("INVALID_TOOL_STREAM")
        self.finished = True
        if reason != ("tool_calls" if self.calls else "stop"):
            raise ProbeError("STREAM_INTERRUPTED")
        calls = [self.calls[i] for i in sorted(self.calls)]
        ids = set()
        parsed = []
        for call in calls:
            name = call["function"]["name"]
            if not call["id"] or call["id"] in ids or name not in validators:
                raise ProbeError("INVALID_TOOL_CALL")
            ids.add(call["id"])
            try:
                arguments = json.loads(call["function"]["arguments"])
            except (ValueError, TypeError, KeyError):
                # A complete stream with broken JSON is recoverable: hand the model
                # a correctable argument fault so it can resend the call, instead of
                # failing the whole task. Truncated streams still stop above.
                parsed.append(ToolCall(call["id"], name, call["function"]["arguments"], None,
                                       ToolFault("INVALID_TOOL_ARGUMENTS", field="arguments",
                                                 expected="a complete JSON object for this tool",
                                                 message="参数不是完整 JSON；请重新发起该调用，只包含工具声明的字段。")))
                continue
            if not isinstance(arguments, dict):
                parsed.append(ToolCall(call["id"], name, {}, None,
                                       ToolFault("INVALID_ARGUMENT", field="arguments",
                                                 expected="a JSON object")))
                continue
            try:
                value = validators[name](arguments)
                fault = None
            except ToolFault as error:
                if not error.correctable:
                    raise ProbeError(error.code) from None
                value, fault = None, error
            except (ValueError, TypeError, KeyError):
                value = None
                fault = ToolFault("INVALID_ARGUMENT", field="arguments",
                                  expected="arguments accepted by the tool")
            parsed.append(ToolCall(call["id"], name, arguments, value, fault))
        if calls:
            self.message["tool_calls"] = calls
            if not self.message['content']:
                self.message['content'] = None
        return copy.deepcopy(self.message), parsed
