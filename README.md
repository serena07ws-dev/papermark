# doc2md · 文档转 Markdown Web 应用

基于 [MinerU](https://github.com/opendatalab/MinerU) 的高精度文档解析服务，支持 PDF、DOCX、图片等多种格式转 Markdown。

## 项目结构

```
doc2md/
├── backend/
│   ├── main.py            # FastAPI 后端（核心 API）
│   ├── requirements.txt   # Python 依赖
│   └── Dockerfile
├── frontend/
│   ├── src/
│   │   ├── App.jsx        # React 主界面
│   │   ├── index.css      # 样式（深色主题）
│   │   └── main.jsx       # 入口
│   ├── index.html
│   ├── package.json
│   ├── vite.config.js
│   ├── nginx.conf
│   └── Dockerfile
└── docker-compose.yml     # 一键部署
```

## 本地开发启动

### 第一步：安装 MinerU

```bash
pip install mineru
```

> MinerU 首次运行会自动下载模型（约 1-2 GB），需要网络连接。

### 第二步：启动后端

```bash
cd backend
pip install -r requirements.txt
uvicorn main:app --reload --port 8000
```

后端启动后访问 `http://localhost:8000/docs` 可查看 API 文档。

### 第三步：启动前端

```bash
cd frontend
npm install
npm run dev
```

前端地址：`http://localhost:5173`

---

## Docker 一键部署（推荐生产环境）

```bash
docker-compose up -d
```

- 前端：http://localhost:3000
- 后端 API：http://localhost:8000

---

## API 说明

| 方法   | 路径                    | 说明                        |
|--------|-------------------------|-----------------------------|
| POST   | `/api/convert`          | 上传文件，返回 task_id      |
| GET    | `/api/task/{task_id}`   | 查询任务状态和 Markdown 结果 |
| GET    | `/api/download/{task_id}` | 下载 .md 文件              |
| DELETE | `/api/task/{task_id}`   | 清理任务数据                |

### 上传示例（curl）

```bash
curl -X POST http://localhost:8000/api/convert \
  -F "file=@/path/to/your.pdf"
```

返回：
```json
{
  "task_id": "abc-123",
  "status": "pending",
  "filename": "your.pdf"
}
```

### 轮询结果

```bash
curl http://localhost:8000/api/task/abc-123
```

`status` 为 `done` 时，`markdown` 字段即为转换结果。

---

## MinerU Backend 选择

在 `main.py` 的 `convert_with_mineru` 函数中可以切换解析引擎：

| backend      | 适用场景                              | 资源需求          |
|--------------|---------------------------------------|-------------------|
| `pipeline`   | 通用文档，精度最高（推荐）            | CPU 可用，GPU 更快 |
| `vlm`        | 复杂排版、学术论文、混合图文          | 需要 GPU (8GB+)   |
| `auto`       | 自动选择                              | 视文档类型        |

---

## 扩展到知识库

文档转成 Markdown 后，可以接入 RAG 流程：

```python
from llama_index.core import SimpleDirectoryReader, VectorStoreIndex

# 读取 MinerU 输出的 Markdown
docs = SimpleDirectoryReader("outputs/").load_data()
index = VectorStoreIndex.from_documents(docs)

# 查询
query_engine = index.as_query_engine()
response = query_engine.query("公司的退款政策是什么？")
```

推荐搭配：LlamaIndex / LangChain + Milvus / Chroma + Claude/GPT-4 API
