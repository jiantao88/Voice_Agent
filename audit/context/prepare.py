"""Create nine standalone, clean repositories and seal the protocol before inference."""
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys

repo = Path.cwd()
lab = Path(sys.argv[1]).resolve()
lab.mkdir(parents=True, exist_ok=False)
here = Path(__file__).resolve().parent
env = dict(os.environ, GIT_CONFIG_NOSYSTEM="1", GIT_CONFIG_GLOBAL=os.devnull,
           GIT_AUTHOR_NAME="Experiment", GIT_COMMITTER_NAME="Experiment",
           GIT_AUTHOR_EMAIL="lab@localhost", GIT_COMMITTER_EMAIL="lab@localhost")

def git(root, *args):
    return subprocess.check_output(["git", "-C", root, *args], env=env)

def digest(data):
    return hashlib.sha256(data).hexdigest()

files = [Path(os.fsdecode(p)) for p in git(repo, "ls-files", "-co", "--exclude-standard", "-z").split(b"\0") if p]
files = sorted({p for p in files if (repo/p).is_file() and p.parts[0] != "audit"})
assert not any(p.name == ".env" for p in files)
docs = {p for p in files if p.suffix.lower() in {".md", ".mdc"} or str(p) == "docs/architecture-diagram.html"}
assert Path("AGENTS.md") in docs
lines = (repo/"AGENTS.md").read_text().splitlines()
domain = [s for s in lines if any(k in s for k in ("pineconeService.js ", "chunkSplitter.js ", "resumeAnalyzer.js "))]
domain += lines[lines.index("## 知识库分组体系")+1:lines.index("## IPC 通道清单")]
entries = []
for n, condition in enumerate("ABCBCACAB", 1):
    root = lab/f"trial-{n}"
    root.mkdir()
    for p in files:
        if condition != "A" and p in docs:
            continue
        target = root/p
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(repo/p, target)
    if condition != "A":
        (root/"AGENTS.md").write_text("\n".join(domain).strip()+"\n" if condition == "B" else "")
    git(root, "init", "-q", "-b", "main")
    git(root, "add", "-f", ".")
    git(root, "commit", "-qm", "Baseline")
    assert not git(root, "status", "--porcelain")
    tree = b"".join(os.fsencode(p) + b"\0" + (root/p).read_bytes() for p in files if p not in docs)
    entries.append(dict(directory=root.name, condition=condition, commit=git(root,"rev-parse","HEAD").decode().strip(), commonTree=digest(tree)))
assert len({e["commonTree"] for e in entries}) == 1
seal = lab/"registration"
seal.mkdir()
for name in ["protocol.json", "probes.cjs", "prepare.py", "evaluate.cjs"]:
    shutil.copy2(here/name, seal/name)
(seal/"trials.json").write_text(json.dumps(entries, indent=2))
git(seal, "init", "-q", "-b", "main")
git(seal, "add", ".")
git(seal, "commit", "-qm", "Register protocol, probes, runner and starting trees")
print(git(seal,"rev-parse","HEAD").decode().strip())
