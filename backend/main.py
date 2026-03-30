"""
doc2md - 文档转 Markdown Web 服务
基于 MinerU 实现 PDF/DOCX/图片等格式的高质量解析
"""
import os
import uuid
import shutil
import asyncio
from pathlib import Path
from typing import Optional

from fastapi import FastAPI, UploadFile, File, HTTPException, BackgroundTasks
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, FileResponse
from pydantic import BaseModel

app = FastAPI(title="doc2md API", version="1.0.0")

# 允许前端跨域访问
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)

# 文件存储目录
UPLOAD_DIR = Path("uploads")
OUTPUT_DIR = Path("outputs")
UPLOAD_DIR.mkdir(exist_ok=True)
OUTPUT_DIR.mkdir(exist_ok=True)

# 任务状态存储（生产环境建议换成 Redis）
tasks: dict = {}

SUPPORTED_TYPES = {
    "application/pdf": "pdf",
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "docx",
    "application/msword": "doc",
    "image/png": "png",
    "image/jpeg": "jpg",
    "image/jpg": "jpg",
    "application/vnd.openxmlformats-officedocument.presentationml.presentation": "pptx",
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": "xlsx",
}


class TaskStatus(BaseModel):
    task_id: str
    status: str          # pending | processing | done | failed
    filename: str
    markdown: Optional[str] = None
    error: Optional[str] = None
    images: list[str] = []


def convert_with_mineru(input_path: Path, output_dir: Path, file_type: str) -> str:
    """
    调用 MinerU 进行文档解析，返回 Markdown 文本。
    MinerU 文档: https://github.com/opendatalab/MinerU
    """
    from mineru.api import convert_file

    result = convert_file(
        file_path=str(input_path),
        output_dir=str(output_dir),
        lang="auto",          # 自动检测语言（支持中英文等109种语言）
        backend="pipeline",   # pipeline 精度最高；VLM backend 适合复杂排版但需GPU
        enable_ocr=True,      # 自动识别扫描版/图片PDF
    )

    # MinerU 输出 markdown 文件路径
    md_file = output_dir / f"{input_path.stem}.md"
    if md_file.exists():
        return md_file.read_text(encoding="utf-8")

    # 兜底：直接从 result 对象获取
    return result.get("markdown", "")


def convert_docx_fallback(input_path: Path) -> str:
    """
    DOCX 备用解析（不依赖 MinerU GPU）
    使用 python-docx + mammoth 作为轻量替代
    """
    import mammoth
    with open(input_path, "rb") as f:
        result = mammoth.convert_to_markdown(f)
    return result.value


def convert_image_fallback(input_path: Path) -> str:
    """
    图片 OCR 备用方案（使用 PaddleOCR）
    """
    from paddleocr import PaddleOCR
    ocr = PaddleOCR(use_angle_cls=True, lang="ch")
    result = ocr.ocr(str(input_path), cls=True)
    lines = [line[1][0] for block in result for line in block]
    return "\n\n".join(lines)


async def process_document(task_id: str, input_path: Path, file_type: str):
    """后台异步处理文档转换任务"""
    output_dir = OUTPUT_DIR / task_id
    output_dir.mkdir(exist_ok=True)

    tasks[task_id]["status"] = "processing"

    try:
        loop = asyncio.get_event_loop()

        # 在线程池中运行 CPU 密集型解析任务，避免阻塞事件循环
        markdown = await loop.run_in_executor(
            None,
            lambda: convert_with_mineru(input_path, output_dir, file_type)
        )

        # 收集 MinerU 提取出的图片列表
        images = [f.name for f in output_dir.glob("*.png")]

        tasks[task_id].update({
            "status": "done",
            "markdown": markdown,
            "images": images,
        })

    except ImportError:
        # MinerU 未安装时的降级处理
        try:
            if file_type == "docx":
                markdown = await loop.run_in_executor(
                    None, lambda: convert_docx_fallback(input_path)
                )
            elif file_type in ("png", "jpg"):
                markdown = await loop.run_in_executor(
                    None, lambda: convert_image_fallback(input_path)
                )
            else:
                raise RuntimeError("请先安装 MinerU: pip install mineru")

            tasks[task_id].update({"status": "done", "markdown": markdown})

        except Exception as e:
            tasks[task_id].update({"status": "failed", "error": str(e)})

    except Exception as e:
        tasks[task_id].update({"status": "failed", "error": str(e)})

    finally:
        # 清理上传的原始文件（可选）
        if input_path.exists():
            input_path.unlink()


# ─── API 路由 ────────────────────────────────────────────────────────────────

@app.post("/api/convert", response_model=TaskStatus, summary="上传文件并开始转换")
async def convert_document(
    background_tasks: BackgroundTasks,
    file: UploadFile = File(...),
):
    """接收文件，创建异步转换任务，立即返回 task_id"""
    content_type = file.content_type or ""
    file_type = SUPPORTED_TYPES.get(content_type)

    # 根据扩展名兜底判断
    if not file_type and file.filename:
        ext = Path(file.filename).suffix.lower().lstrip(".")
        file_type = ext if ext in SUPPORTED_TYPES.values() else None

    if not file_type:
        raise HTTPException(
            status_code=415,
            detail=f"不支持的文件类型: {content_type}。支持: PDF, DOCX, PNG, JPG, PPTX, XLSX"
        )

    task_id = str(uuid.uuid4())
    input_path = UPLOAD_DIR / f"{task_id}_{file.filename}"

    # 保存上传文件
    with open(input_path, "wb") as f:
        shutil.copyfileobj(file.file, f)

    # 初始化任务状态
    tasks[task_id] = {
        "task_id": task_id,
        "status": "pending",
        "filename": file.filename,
        "markdown": None,
        "error": None,
        "images": [],
    }

    # 异步后台处理
    background_tasks.add_task(process_document, task_id, input_path, file_type)

    return TaskStatus(**tasks[task_id])


@app.get("/api/task/{task_id}", response_model=TaskStatus, summary="查询转换任务状态")
async def get_task(task_id: str):
    """轮询任务进度，status=done 时返回 markdown 内容"""
    if task_id not in tasks:
        raise HTTPException(status_code=404, detail="任务不存在")
    return TaskStatus(**tasks[task_id])


@app.get("/api/download/{task_id}", summary="下载 Markdown 文件")
async def download_markdown(task_id: str):
    """以 .md 文件形式下载转换结果"""
    if task_id not in tasks or tasks[task_id]["status"] != "done":
        raise HTTPException(status_code=404, detail="任务未完成或不存在")

    md_content = tasks[task_id]["markdown"]
    filename = Path(tasks[task_id]["filename"]).stem + ".md"
    output_path = OUTPUT_DIR / task_id / filename
    output_path.parent.mkdir(parents=True, exist_ok=True)
    output_path.write_text(md_content, encoding="utf-8")

    return FileResponse(output_path, filename=filename, media_type="text/markdown")


@app.delete("/api/task/{task_id}", summary="清理任务数据")
async def delete_task(task_id: str):
    if task_id not in tasks:
        raise HTTPException(status_code=404, detail="任务不存在")
    tasks.pop(task_id)
    task_dir = OUTPUT_DIR / task_id
    if task_dir.exists():
        shutil.rmtree(task_dir)
    return {"message": "已清理"}


@app.get("/health")
async def health():
    return {"status": "ok"}
