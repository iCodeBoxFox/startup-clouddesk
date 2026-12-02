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
  -- 腾讯云官方算价：CAM SecretId/SecretKey；配置后优先走官方询价。密钥只写服务器 config.db（600）。
  ('TENCENT_SECRET_ID', '请替换为 CAM SecretId'),
  ('TENCENT_SECRET_KEY', '请替换为 CAM SecretKey'),
  ('TENCENT_PRICE_MODE', 'official'),
  -- 自定义算价网关（可选）：配置后报价官网价走该网关；不配置则回退知识库并在响应里标 pricingSource=kb。
  -- 密钥只写服务器上的 config.db（600），不提交仓库、不返回前端。
  ('TENCENT_PRICE_API_URL', 'https://price-api.example.com/v1/price'),
  ('TENCENT_PRICE_API_KEY', '请替换为算价 API 密钥'),
  ('TENCENT_PRICE_TIMEOUT_MS', '20000'),
  ('ALLOW_ORIGINS', 'http://101.200.189.184,http://127.0.0.1:4173,http://localhost:4173,https://icodeboxfox.github.io,null'),
  ('DAILY_GENERATE_MAX', '200'),
  ('BRIDGE_TOKEN', ''),
  ('PUBLISH_AUTO', '0'),
  ('HEADLESS', '0');
