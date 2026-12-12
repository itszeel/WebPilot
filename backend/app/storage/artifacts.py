from __future__ import annotations

import re
from pathlib import Path


class ArtifactStore:
    """Path-safe local storage for run screenshots, ARIA snapshots, downloads, and sessions."""

    def __init__(self, root_dir: Path) -> None:
        self.root_dir = root_dir.resolve()
        self.root_dir.mkdir(parents=True, exist_ok=True)
        (self.root_dir / "runs").mkdir(parents=True, exist_ok=True)
        (self.root_dir / "sessions").mkdir(parents=True, exist_ok=True)

    def get_run_dir(self, run_id: int) -> Path:
        run_dir = (self.root_dir / "runs" / str(run_id)).resolve()
        if not run_dir.is_relative_to(self.root_dir):
            raise ValueError("Invalid run directory")
        run_dir.mkdir(parents=True, exist_ok=True)
        return run_dir

    def get_session_path(self, session_name: str) -> Path:
        safe_name = re.sub(r"[^a-zA-Z0-9._-]+", "_", session_name).strip("._") or "default"
        return (self.root_dir / "sessions" / f"{safe_name}.json").resolve()

    def save_bytes(self, run_id: int, relative_name: str, data: bytes) -> str:
        run_dir = self.get_run_dir(run_id)
        target = self._resolve_within(run_dir, relative_name)
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(data)
        return target.relative_to(self.root_dir).as_posix()

    def save_text(self, run_id: int, relative_name: str, text: str) -> str:
        return self.save_bytes(run_id, relative_name, text.encode("utf-8"))

    def resolve_safe_path(self, relative_path: str) -> Path:
        return self._resolve_within(self.root_dir, relative_path)

    def resolve_run_artifact(self, run_id: int, artifact_path: str) -> Path:
        run_dir = self.get_run_dir(run_id)
        prefix = f"runs/{run_id}/"
        if artifact_path.startswith("runs/") and not artifact_path.startswith(prefix):
            raise ValueError("Cross-run artifact access is not allowed")
        inner = artifact_path.removeprefix(prefix)
        return self._resolve_within(run_dir, inner)

    def get_safe_download_dest(self, run_id: int, suggested_filename: str | None) -> Path:
        run_dir = self.get_run_dir(run_id)
        safe_name = Path(suggested_filename or "download.bin").name
        if not safe_name or safe_name in {".", ".."}:
            safe_name = "download.bin"
        return self._resolve_within(run_dir, safe_name)

    @staticmethod
    def _resolve_within(base_dir: Path, relative_path: str) -> Path:
        candidate_raw = Path(relative_path)
        if candidate_raw.is_absolute():
            raise ValueError("Absolute artifact paths are not allowed")
        resolved = (base_dir / candidate_raw).resolve()
        if not resolved.is_relative_to(base_dir.resolve()):
            raise ValueError("Path traversal outside artifact root is not allowed")
        return resolved
