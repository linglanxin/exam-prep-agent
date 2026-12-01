#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ENV_FILE="${SCRIPT_DIR}/../.env"

if [[ ! -f "${ENV_FILE}" ]]; then
  echo "[ERROR] 缺少 ${ENV_FILE}，请先复制 .env.example 为 .env 并填入 ADMIN_BOOTSTRAP_TOKEN、SILICONFLOW_API_KEY 与 JWT_SECRET。"
  exit 1
fi

set -a
# shellcheck disable=SC1090
source "${ENV_FILE}"
set +a

for required_var in SILICONFLOW_API_KEY JWT_SECRET ADMIN_BOOTSTRAP_TOKEN; do
  val="${!required_var:-}"
  if [[ -z "${val}" || "${val}" == replace-with-* || "${val}" == sk-replace-* ]]; then
    echo "[ERROR] 环境变量 ${required_var} 未配置或仍为占位符，请先编辑 ${ENV_FILE}。"
    exit 1
  fi
done

HOST_PORT="${CLOUD_HELPER_PORT:-18090}"
echo "[INFO] 正在构建并启动 exam-prep-cloud-helper（宿主机端口: ${HOST_PORT}，独立网段: 172.25.0.0/16）..."
cd "${SCRIPT_DIR}"
docker compose --env-file "${ENV_FILE}" up -d --build

echo "[INFO] 等待服务就绪..."
for _ in $(seq 1 20); do
  if curl -fsS "http://127.0.0.1:${HOST_PORT}/health" >/dev/null 2>&1; then
    echo "[OK] cloud_helper 已就绪：$(curl -fsS "http://127.0.0.1:${HOST_PORT}/health")"
    exit 0
  fi
  sleep 1
done

echo "[ERROR] 健康检查超时，请执行 docker logs exam-prep-cloud-helper 排查。"
exit 1
