"""Background Job Manager for non-blocking AI custom production line builds."""

from __future__ import annotations

import threading
import time
import uuid
from dataclasses import dataclass, field
from typing import Any

from .custom_generator import GenerationResult, generate_custom_production_line


@dataclass
class BuildJob:
    job_id: str
    status: str = "queued"  # queued | running | completed | failed
    stage: str = "queued"
    progress: int = 0
    message: str = "等待排程..."
    provider: str = "anthropic"
    model: str | None = None
    logs: list[str] = field(default_factory=list)
    result: dict[str, Any] | None = None
    error: str | None = None
    created_at: float = field(default_factory=time.time)

    def to_dict(self) -> dict[str, Any]:
        return {
            "job_id": self.job_id,
            "status": self.status,
            "stage": self.stage,
            "progress": self.progress,
            "message": self.message,
            "provider": self.provider,
            "model": self.model,
            "logs": list(self.logs),
            "result": self.result,
            "error": self.error,
        }


class BuildJobManager:
    def __init__(self) -> None:
        self._lock = threading.RLock()
        self._jobs: dict[str, BuildJob] = {}

    def start_job(
        self,
        *,
        requirement: str,
        provider: str,
        model: str | None = None,
        user_st_code: str | None = None,
        rack_config: dict[str, Any] | None = None,
        control_spec: dict[str, Any] | None = None,
        tags_csv: str | None = None,
        api_key: str | None = None,
        base_url: str | None = None,
    ) -> BuildJob:
        job_id = uuid.uuid4().hex[:12]
        job = BuildJob(
            job_id=job_id,
            status="running",
            stage="starting",
            progress=5,
            message="初始化 AI 自由建廠管線...",
            provider=provider,
            model=model,
        )
        with self._lock:
            self._jobs[job_id] = job

        def _worker() -> None:
            def _on_progress(stage: str, pct: int, msg: str) -> None:
                with self._lock:
                    job.stage = stage
                    job.progress = pct
                    job.message = msg
                    job.logs.append(f"[{pct:3d}%] {msg}")

            try:
                res: GenerationResult = generate_custom_production_line(
                    requirement=requirement,
                    provider=provider,
                    model=model,
                    user_st_code=user_st_code,
                    rack_config=rack_config,
                    control_spec=control_spec,
                    tags_csv=tags_csv,
                    api_key=api_key,
                    base_url=base_url,
                    on_progress=_on_progress,
                )
                with self._lock:
                    job.status = "completed"
                    job.stage = "done"
                    job.progress = 100
                    job.model = res.model
                    job.result = {
                        "scene_id": res.scene_id,
                        "scene_name": res.scene_name,
                        "provider": res.provider,
                        "model": res.model,
                        "elapsed_s": res.elapsed_s,
                        "verification": res.verification,
                    }
            except Exception as exc:
                with self._lock:
                    job.status = "failed"
                    job.stage = "failed"
                    job.error = str(exc)
                    job.message = f"生成失敗：{exc}"
                    job.logs.append(f"[ERR] {exc}")

        t = threading.Thread(target=_worker, name=f"ai-build-{job_id}", daemon=True)
        t.start()
        return job

    def get_job(self, job_id: str) -> dict[str, Any] | None:
        with self._lock:
            job = self._jobs.get(job_id)
            return job.to_dict() if job else None
