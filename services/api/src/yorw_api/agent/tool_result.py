"""Model-facing results. Domain handlers and audit records keep their own representations."""
import json


def envelope(data):
    citations = []
    items = data.get('items')
    for item in (data, data.get('source'), *(items if isinstance(items,list) else ())):
        if isinstance(item,dict) and item.get('citation'):
            citations.append({key:item[key] for key in ('citation','kind','title','url','doi','page','block_id','version')
                              if key in item})
    error = data.get('error')
    if isinstance(error,dict) and 'correctable' in data:
        error = {**error,'correctable':data['correctable']}
    if error is None and data.get('code') and data.get('state') in ('unavailable','error'):
        error = {'code':data['code'],'correctable':False}
    return {'ok':error is None,'data':data,'sources':citations,'error':error,
            'truncated':bool(data.get('truncated') or data.get('items_truncated') or data.get('compacted')),
            'next':data.get('next',data.get('next_page'))}


def encode(data):
    return json.dumps(envelope(data),ensure_ascii=False)


def decode(content):
    """Unwrap a result, accepting old flat fixture or replay data as well."""
    value=json.loads(content)
    if isinstance(value,dict) and isinstance(value.get('data'),dict) and 'ok' in value and 'sources' in value:
        return value['data']
    return value
