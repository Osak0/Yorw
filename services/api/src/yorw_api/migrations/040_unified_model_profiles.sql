ALTER TABLE model_defaults ADD COLUMN generation_id TEXT REFERENCES model_profiles(id) ON DELETE SET NULL;
ALTER TABLE model_profiles ADD COLUMN context_window INTEGER;
ALTER TABLE model_profiles ADD COLUMN max_output_tokens INTEGER;

INSERT INTO model_profiles(id,name,provider,base_url,model,version,legacy_version,updated_at)
SELECT '00000000-0000-4000-8000-000000000002','原聊天配置','compatible',base_url,model,1,version,updated_at
FROM provider_configs AS legacy
WHERE kind='chat' AND NOT EXISTS (
 SELECT 1 FROM model_profiles AS profile WHERE profile.legacy_version=legacy.version
 AND profile.base_url=legacy.base_url AND profile.model=legacy.model
);

UPDATE model_defaults
SET generation_id=(SELECT profile.id FROM model_profiles AS profile JOIN provider_configs AS legacy
 ON legacy.kind='chat' AND profile.legacy_version=legacy.version
 AND profile.base_url=legacy.base_url AND profile.model=legacy.model ORDER BY profile.id LIMIT 1)
WHERE singleton=1;
UPDATE model_defaults SET research_id=generation_id, version=version+1
WHERE singleton=1 AND research_id IS NULL AND generation_id IS NOT NULL;
