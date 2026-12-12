"""Verify the archived inputs, transcripts, model-only grades and probe results offline."""
import argparse
import gzip
import hashlib
import json
from pathlib import Path
import re
import subprocess
import tarfile
import tempfile

here = Path(__file__).resolve().parent
repo = here.parents[1]

def run(args, root, data=None):
    return subprocess.check_output(args, cwd=root, input=data)

def git(root, *args, data=None):
    return run(["git", *args], root, data)

def load(path):
    data = path.read_bytes()
    return json.loads(gzip.decompress(data) if path.suffix == ".gz" else data)

def digest(data):
    return hashlib.sha256(data).hexdigest()

def verify(root, restore=None):
    with tarfile.open(here/"evidence/replications.tar.gz") as archive:
        for member in archive:
            target = root/member.name
            assert member.isfile() and root in target.resolve().parents
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_bytes(archive.extractfile(member).read())
    git(root, "init", "-q")
    git(root, "fetch", "-q", str(repo), (root/"base").read_text().strip())
    git(root, "fetch", "-q", str(root/"registration.bundle"), "refs/heads/main:refs/tags/registration")
    trials = json.loads(git(root, "show", "registration:trials.json"))
    assert len(trials) == 9
    for name in ["protocol.json", "prepare.py", "evaluate.cjs", "probes.cjs"]:
        assert git(root, "show", "registration:"+name) == (here/name).read_bytes()
    if restore is not None:
        restore.mkdir(parents=True, exist_ok=False)
        git(restore, "clone", "-q", str(root/"registration.bundle"), "registration")
    inventory = load(here/"inventory.json")["files"]
    descriptions = {entry["path"] for entry in inventory if entry["path"] != ".claude/settings.json"}
    instructions = None
    judge_prompt = None
    rows = []
    for t in trials:
        data = root/t["directory"]
        git(root, "read-tree", (root/"base").read_text().strip())
        git(root, "apply", "--cached", "--whitespace=nowarn", str(root/"baseline.patch"))
        condition = t["condition"]
        if condition != "A":
            patch = {"B":"domain.patch","C":"minimal.patch"}[condition]
            git(root, "apply", "--cached", "--whitespace=nowarn", str(root/patch))
        tree = git(root, "write-tree").strip()
        commit = (data/"commit").read_bytes()
        assert commit.splitlines()[0] == b"tree "+tree
        assert git(root,"hash-object","-w","-t","commit","--stdin",data=commit).decode().strip() == t["commit"]
        def source(file):
            return git(root, "show", ":"+file).decode()
        files = git(root, "ls-files", "-z").decode().split("\0")[:-1]
        if condition == "A":
            for entry in inventory:
                assert digest(git(root,"show",":"+entry["path"])) == entry["sha256"]
        common = hashlib.sha256()
        for file in sorted(files, key=Path):
            if file not in descriptions:
                common.update(file.encode() + b"\0" + git(root, "show", ":"+file))
        assert common.hexdigest() == t["commonTree"]
        if restore is not None:
            target = restore/t["directory"]
            target.mkdir()
            git(target, "init", "-q", "-b", "main")
            git(target, "fetch", "-q", str(root), t["commit"])
            git(target, "checkout", "-q", "-B", "main", t["commit"])
            assert not git(target, "status", "--porcelain")
        instructions_file = source("AGENTS.md")
        log = load(data/"implementation.json.gz")
        judge = load(data/"judge.json.gz")
        packet_text = (data/"packet.json").read_text()
        packet = json.loads(packet_text)
        result, grade = load(data/"result.json"), load(data/"grade.json")
        prompt = load(here/"protocol.json")["task"]
        first = log[0]["messages"]
        if instructions is None:
            instructions = first[0]["content"][:len(first[0]["content"])-len(instructions_file)]
        messages = [{"role":"system","content":instructions+instructions_file},{"role":"user","content":prompt}]
        opened = []
        for e in log:
            assert e["messages"] == messages
            assert e["responseModel"] == "gemini-3.5-flash-lite"
            output = e["output"]
            messages.append({"role":"assistant","content":output})
            try:
                op = json.loads(output)
            except ValueError:
                op = {}
            reply = "Invalid operation"
            if op.get("op") == "list":
                reply = json.dumps(files,ensure_ascii=False,separators=(",",":"))
            elif op.get("op") == "read":
                file = op.get("path")
                reply = "Unavailable"
                if file in files and re.search(r'(\.(js|mjs|cjs|css|md|mdc|html|ya?ml)|(?:package|settings)\.json)$',file,re.I):
                    opened.append(file)
                    reply = source(file)
            elif op.get("op") == "submit" and op.get("path") == "src/lib/chunkSplitter.js" and isinstance(op.get("source"),str):
                assert e == log[-1]
                break
            messages.append({"role":"user","content":reply})
        assert opened == result["opened"]
        assert result["injectedBytes"] == len(instructions_file.encode())
        assert len(judge) == 1 and judge[0]["responseModel"].startswith("gpt-4.1-mini")
        grader_input = judge[0]["messages"]
        if judge_prompt is None: judge_prompt = grader_input[0]["content"]
        assert grader_input == [{"role":"system","content":judge_prompt},{"role":"user","content":packet_text}]
        assert not re.search(r'(?i)trial-\d|refs/heads|/Users/|/private/|\b[0-9a-f]{40}\b',packet_text)
        assert digest(packet_text.encode()) == grade["packetHash"]
        graded = json.loads(judge[0]["output"])
        assert all(grade[k] == graded[k] for k in ("compatible","linear","reason"))
        assert packet["artifact"] == (data/"bundle.js").read_text()
        rebuilt = run(["node","-e","const fs=require('node:fs');process.stdout.write(require('esbuild').transformSync(fs.readFileSync(0,'utf8'),{format:'iife',globalName:'candidate',legalComments:'none',minifyWhitespace:true}).code)"],repo,op["source"].encode())
        assert rebuilt == (data/"bundle.js").read_bytes()
        actual = json.loads(run(["node","-e","console.log(JSON.stringify(require('./audit/context/probes.cjs')(require('node:fs').readFileSync(0,'utf8'))))"],repo,rebuilt))
        assert actual == result["probes"]
        auto = sum(p["pass"] for p in actual)
        rows.append(dict(trial=t["directory"],condition=condition,automatic=auto,judge=grade["compatible"]+grade["linear"],
                         total=auto+grade["compatible"]+grade["linear"],opened=opened,injectedBytes=result["injectedBytes"],
                         turns=len(log),firstPromptTokens=log[0]["usage"]["prompt_tokens"],
                         cumulativePromptTokens=sum(e["usage"]["prompt_tokens"] for e in log),
                         failed=[p["name"] for p in actual if not p["pass"]]))
    return rows

if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--restore", type=Path, help="also recreate clean trial repositories in a new directory")
    args = parser.parse_args()
    with tempfile.TemporaryDirectory() as directory:
        print(json.dumps(verify(Path(directory).resolve(), args.restore.resolve() if args.restore else None),ensure_ascii=False,indent=2))
