"""部署深度分析的大模型转发 Worker（worker/llm-proxy.js）到 Cloudflare。

用法：uv run python pipeline/deploy_worker.py
读取 pipeline/.env 里的 CLOUDFLARE_API_TOKEN（Workers 编辑权限）和 DASHSCOPE_API_KEY（团队百炼密钥）；
脚本上传后把密钥写入 Worker 的密钥变量，并开启 workers.dev 访问地址。密钥只经由 Cloudflare API 传输，不写入任何文件。
"""
import json
import pathlib
import sys
import urllib.request
import uuid

HERE = pathlib.Path(__file__).resolve().parent
ROOT = HERE.parent
NAME = "pai-llm"
API = "https://api.cloudflare.com/client/v4"


def env() -> dict:
    out = {}
    for line in (HERE / ".env").read_text(encoding="utf-8").splitlines():
        if "=" in line and not line.strip().startswith("#"):
            k, v = line.split("=", 1)
            out[k.strip()] = v.strip()
    return out


def call(method: str, path: str, token: str, data: bytes | None = None, ctype: str = "application/json") -> dict:
    req = urllib.request.Request(API + path, data=data, method=method, headers={"Authorization": "Bearer " + token, "Content-Type": ctype})
    try:
        with urllib.request.urlopen(req, timeout=60) as r:
            return json.loads(r.read().decode())
    except urllib.error.HTTPError as e:
        return json.loads(e.read().decode() or "{}")


def main() -> None:
    e = env()
    token, key = e.get("CLOUDFLARE_API_TOKEN"), e.get("DASHSCOPE_API_KEY")
    if not token or not key:
        sys.exit("pipeline/.env 缺少 CLOUDFLARE_API_TOKEN 或 DASHSCOPE_API_KEY")
    acc = call("GET", "/accounts", token)["result"][0]["id"]
    src = (ROOT / "worker" / "llm-proxy.js").read_text(encoding="utf-8")
    model = e.get("LLM_MODEL_MAX")
    if model:
        src = src.replace("const DEFAULT_MODEL = 'qwen3.8-max';", f"const DEFAULT_MODEL = '{model}';")
    if e.get("LLM_BASE_URL"):
        src = src.replace("const UPSTREAM = 'https://token-plan.cn-beijing.maas.aliyuncs.com/compatible-mode/v1';", f"const UPSTREAM = '{e['LLM_BASE_URL'].rstrip('/')}';")
    b = uuid.uuid4().hex
    meta = {"main_module": "worker.js", "compatibility_date": "2025-01-01"}
    body = (f"--{b}\r\nContent-Disposition: form-data; name=\"metadata\"\r\nContent-Type: application/json\r\n\r\n{json.dumps(meta)}\r\n"
            f"--{b}\r\nContent-Disposition: form-data; name=\"worker.js\"; filename=\"worker.js\"\r\nContent-Type: application/javascript+module\r\n\r\n{src}\r\n--{b}--\r\n").encode()
    r = call("PUT", f"/accounts/{acc}/workers/scripts/{NAME}", token, body, f"multipart/form-data; boundary={b}")
    print("上传脚本", r.get("success"), r.get("errors"))
    r = call("PUT", f"/accounts/{acc}/workers/scripts/{NAME}/secrets", token, json.dumps({"name": "DASHSCOPE_API_KEY", "text": key, "type": "secret_text"}).encode())
    print("写入密钥", r.get("success"), r.get("errors"))
    r = call("POST", f"/accounts/{acc}/workers/scripts/{NAME}/subdomain", token, json.dumps({"enabled": True}).encode())
    print("开启 workers.dev", r.get("success"), r.get("errors"))
    sub = call("GET", f"/accounts/{acc}/workers/subdomain", token).get("result", {}).get("subdomain")
    print(f"地址：https://{NAME}.{sub}.workers.dev")


if __name__ == "__main__":
    main()
