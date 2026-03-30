import { useState, useCallback, useRef } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { Prism as SyntaxHighlighter } from "react-syntax-highlighter";
import { vscDarkPlus } from "react-syntax-highlighter/dist/esm/styles/prism";

const API_BASE = import.meta.env.VITE_API_BASE || "http://localhost:8000";

const ACCEPT_TYPES = ".pdf,.docx,.doc,.png,.jpg,.jpeg,.pptx,.xlsx";

// 文件类型图标映射
const FILE_ICONS = {
  pdf: "📄", docx: "📝", doc: "📝",
  png: "🖼️", jpg: "🖼️", jpeg: "🖼️",
  pptx: "📊", xlsx: "📊",
};

function FileIcon({ filename }) {
  const ext = filename?.split(".").pop()?.toLowerCase();
  return <span className="file-icon">{FILE_ICONS[ext] || "📁"}</span>;
}

function StatusBadge({ status }) {
  const map = {
    pending:    { label: "等待中",   cls: "badge-pending" },
    processing: { label: "解析中…", cls: "badge-processing" },
    done:       { label: "已完成",   cls: "badge-done" },
    failed:     { label: "失败",     cls: "badge-failed" },
  };
  const { label, cls } = map[status] || { label: status, cls: "" };
  return <span className={`badge ${cls}`}>{label}</span>;
}

function DropZone({ onFiles, disabled }) {
  const [dragging, setDragging] = useState(false);
  const inputRef = useRef();

  const handleDrop = useCallback((e) => {
    e.preventDefault();
    setDragging(false);
    if (disabled) return;
    const files = Array.from(e.dataTransfer.files);
    if (files.length) onFiles(files);
  }, [onFiles, disabled]);

  const handleChange = (e) => {
    const files = Array.from(e.target.files);
    if (files.length) onFiles(files);
    e.target.value = "";
  };

  return (
    <div
      className={`dropzone ${dragging ? "dragging" : ""} ${disabled ? "disabled" : ""}`}
      onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
      onDragLeave={() => setDragging(false)}
      onDrop={handleDrop}
      onClick={() => !disabled && inputRef.current?.click()}
    >
      <input
        ref={inputRef}
        type="file"
        accept={ACCEPT_TYPES}
        multiple
        style={{ display: "none" }}
        onChange={handleChange}
      />
      <div className="dropzone-content">
        <div className="dropzone-icon">📂</div>
        <p className="dropzone-main">点击或拖拽文件到此处</p>
        <p className="dropzone-sub">支持 PDF · DOCX · PNG · JPG · PPTX · XLSX</p>
      </div>
    </div>
  );
}

function MarkdownViewer({ content }) {
  return (
    <div className="markdown-body">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={{
          code({ node, inline, className, children, ...props }) {
            const match = /language-(\w+)/.exec(className || "");
            return !inline && match ? (
              <SyntaxHighlighter style={vscDarkPlus} language={match[1]} PreTag="div" {...props}>
                {String(children).replace(/\n$/, "")}
              </SyntaxHighlighter>
            ) : (
              <code className={className} {...props}>{children}</code>
            );
          },
          table({ children }) {
            return <div className="table-wrapper"><table>{children}</table></div>;
          },
        }}
      >
        {content}
      </ReactMarkdown>
    </div>
  );
}

export default function App() {
  const [tasks, setTasks] = useState([]);        // 所有任务列表
  const [selectedId, setSelectedId] = useState(null);  // 当前查看的任务
  const [viewMode, setViewMode] = useState("preview");  // preview | source

  const selectedTask = tasks.find((t) => t.task_id === selectedId);

  // 轮询任务状态
  const pollTask = useCallback((taskId) => {
    const interval = setInterval(async () => {
      try {
        const res = await fetch(`${API_BASE}/api/task/${taskId}`);
        const data = await res.json();
        setTasks((prev) =>
          prev.map((t) => (t.task_id === taskId ? { ...t, ...data } : t))
        );
        if (data.status === "done" || data.status === "failed") {
          clearInterval(interval);
          setSelectedId(taskId);
        }
      } catch {
        clearInterval(interval);
      }
    }, 1500);
  }, []);

  // 上传文件
  const handleFiles = useCallback(async (files) => {
    for (const file of files) {
      const formData = new FormData();
      formData.append("file", file);

      // 创建占位任务
      const tempId = `tmp-${Date.now()}-${Math.random()}`;
      setTasks((prev) => [
        { task_id: tempId, status: "pending", filename: file.name, markdown: null, error: null },
        ...prev,
      ]);

      try {
        const res = await fetch(`${API_BASE}/api/convert`, {
          method: "POST",
          body: formData,
        });
        if (!res.ok) {
          const err = await res.json();
          setTasks((prev) =>
            prev.map((t) =>
              t.task_id === tempId
                ? { ...t, status: "failed", error: err.detail }
                : t
            )
          );
          continue;
        }
        const data = await res.json();
        // 替换临时 ID
        setTasks((prev) =>
          prev.map((t) => (t.task_id === tempId ? { ...t, ...data } : t))
        );
        pollTask(data.task_id);
      } catch (e) {
        setTasks((prev) =>
          prev.map((t) =>
            t.task_id === tempId
              ? { ...t, status: "failed", error: "网络错误，请检查后端是否启动" }
              : t
          )
        );
      }
    }
  }, [pollTask]);

  // 下载 Markdown
  const handleDownload = async (taskId, filename) => {
    const a = document.createElement("a");
    a.href = `${API_BASE}/api/download/${taskId}`;
    a.download = filename.replace(/\.\w+$/, ".md");
    a.click();
  };

  // 复制到剪贴板
  const handleCopy = async (text) => {
    await navigator.clipboard.writeText(text);
    alert("已复制到剪贴板");
  };

  return (
    <div className="app">
      {/* 顶栏 */}
      <header className="topbar">
        <div className="topbar-logo">
          <span className="logo-icon">⚡</span>
          <span className="logo-text">doc2md</span>
        </div>
        <p className="topbar-sub">高精度文档转 Markdown · 基于 MinerU</p>
      </header>

      <div className="layout">
        {/* 左侧：上传 + 任务列表 */}
        <aside className="sidebar">
          <DropZone onFiles={handleFiles} disabled={false} />

          {tasks.length > 0 && (
            <div className="task-list">
              <h3 className="task-list-title">转换记录</h3>
              {tasks.map((task) => (
                <div
                  key={task.task_id}
                  className={`task-item ${selectedId === task.task_id ? "active" : ""}`}
                  onClick={() => task.status === "done" && setSelectedId(task.task_id)}
                >
                  <FileIcon filename={task.filename} />
                  <div className="task-info">
                    <p className="task-name" title={task.filename}>{task.filename}</p>
                    <StatusBadge status={task.status} />
                    {task.error && <p className="task-error">{task.error}</p>}
                  </div>
                  {task.status === "done" && (
                    <button
                      className="btn-icon"
                      title="下载 .md 文件"
                      onClick={(e) => { e.stopPropagation(); handleDownload(task.task_id, task.filename); }}
                    >⬇️</button>
                  )}
                </div>
              ))}
            </div>
          )}
        </aside>

        {/* 右侧：预览区域 */}
        <main className="preview-panel">
          {!selectedTask || !selectedTask.markdown ? (
            <div className="empty-state">
              <div className="empty-icon">📄</div>
              <p>上传文件后，Markdown 预览将在此显示</p>
            </div>
          ) : (
            <>
              <div className="preview-toolbar">
                <span className="preview-filename">
                  <FileIcon filename={selectedTask.filename} />
                  {selectedTask.filename}
                </span>
                <div className="toolbar-actions">
                  <div className="tab-switch">
                    <button
                      className={viewMode === "preview" ? "tab active" : "tab"}
                      onClick={() => setViewMode("preview")}
                    >预览</button>
                    <button
                      className={viewMode === "source" ? "tab active" : "tab"}
                      onClick={() => setViewMode("source")}
                    >源码</button>
                  </div>
                  <button className="btn-action" onClick={() => handleCopy(selectedTask.markdown)}>
                    复制
                  </button>
                  <button className="btn-action btn-primary" onClick={() => handleDownload(selectedTask.task_id, selectedTask.filename)}>
                    下载 .md
                  </button>
                </div>
              </div>

              <div className="preview-content">
                {viewMode === "preview" ? (
                  <MarkdownViewer content={selectedTask.markdown} />
                ) : (
                  <pre className="source-view">{selectedTask.markdown}</pre>
                )}
              </div>
            </>
          )}
        </main>
      </div>
    </div>
  );
}
