-- CloudDesk 线上服务配置表（SQLite）
-- 实际密钥只写进服务器上的 config.db，权限 600；不提交到仓库，不返回给前端。
create table if not exists config (
  key text primary key,
  value text not null,
  updated_at text default current_timestamp
);
insert or replace into config(key, value) values
  ('PORT', '4318'),
  ('LLM_BASE_URL', 'https://api.deepseek.com/v1'),
  ('LLM_API_KEY', 'sk-请替换为真实密钥'),
  ('LLM_MODEL', 'deepseek-chat'),
  ('ALLOW_ORIGINS', 'http://101.200.189.184,http://127.0.0.1:4173,http://localhost:4173,https://icodeboxfox.github.io,null'),
  ('DAILY_GENERATE_MAX', '200'),
  ('BRIDGE_TOKEN', ''),
  ('PUBLISH_AUTO', '0'),
  ('HEADLESS', '0');
