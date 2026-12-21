"""Document thread identity, legacy display, and explicit answer-to-note save."""
import json
import re
from uuid import uuid4

from fastapi import HTTPException

from .library import now


class DocumentResearch:
    def __init__(self, host, chat):
        self.host, self.chat = host, chat

    def session_id(self, identity):
        rows=self.host.rows('SELECT r.id FROM document_research_sessions d JOIN research_sessions r '
                            'ON r.id=d.session_id WHERE d.document_id=? AND r.deleted_at IS NULL',(identity,))
        return rows[0]['id'] if rows else None

    def legacy(self, identity, session_id=None):
        if not self.chat:
            return []
        if session_id is None:
            return self.chat.list(identity)['items']
        return [self.chat.message(row['message_id']) for row in self.host.rows(
            'SELECT l.message_id FROM document_research_legacy l JOIN messages m ON m.id=l.message_id '
            'WHERE l.document_id=? AND l.session_id=? ORDER BY m.created_at,m.id',(identity,session_id))]

    def open(self, identity):
        with self.host.db.lock:
            self.host.library.document(identity)
            session_id=self.session_id(identity)
            return {'session_id':session_id,'legacy':[] if session_id else self.legacy(identity)}

    def save_note(self, identity):
        with self.host.db.write() as conn:
            rows=self.host.rows('SELECT t.* FROM research_tasks t JOIN research_sessions s ON s.id=t.session_id '
                                'WHERE t.id=? AND s.deleted_at IS NULL',(identity,))
            if not rows:
                raise HTTPException(404,detail='TASK_NOT_FOUND')
            task=rows[0]
            document_id=json.loads(task['scope_json']).get('document_id')
            if not document_id:
                raise HTTPException(409,detail='DOCUMENT_SCOPE_REQUIRED')
            self.host.library.document(document_id)
            if task['status']!='completed':
                raise HTTPException(409,detail='ANSWER_NOT_COMPLETE')
            existing=conn.execute('SELECT note_id FROM document_research_saved_notes WHERE task_id=?',(identity,)).fetchone()
            if existing:
                return {'id':existing[0]}
            used=set(re.findall(r'\[([SW]\d+)\]',task['body_md']))
            allowed={document_id, *json.loads(task['request_json']).get('selected_document_ids', [])}
            sources=[]
            for source in json.loads(task['sources_json']):
                if source['citation'] not in used or source.get('document_id') not in allowed:
                    continue
                reference={**source,'research_task_id':identity,'source_version':source['version']}
                if source['kind']=='document':
                    reference.update(source_object_id=source['document_id'],extraction_version=int(source['version']),
                                     physical_page=source.get('page'),quote=source['text'])
                else:
                    reference['source_object_id']=source['object_id']
                sources.append(reference)
            for source in json.loads(task['web_sources_json']):
                if source['citation'] in used:
                    sources.append({**source,'source_type':source.get('kind') or 'web','kind':'web',
                                    'research_task_id':identity})
            body='# AI 讨论笔记（待人工核查）\n\n问题：'+task['question']+'\n\n'+task['body_md']
            if sources:
                body+='\n\n## 本次引用\n\n'+'\n'.join(
                    '- [{citation}] {title}{link}'.format(citation=s['citation'],title=s.get('title') or '',
                        link=' · '+s['url'] if s['kind']=='web' else '') for s in sources)
            note_id=str(uuid4())
            stamp=now()
            conn.execute('INSERT INTO notes(id,document_id,body_md,sources_json,created_at,updated_at) VALUES(?,?,?,?,?,?)',
                         (note_id,document_id,body,json.dumps(sources,ensure_ascii=False),stamp,stamp))
            conn.execute('INSERT INTO document_research_saved_notes(task_id,note_id) VALUES(?,?)',(identity,note_id))
            return {'id':note_id}
