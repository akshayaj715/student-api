import express from "express";
import bodyParser from "body-parser";
import { Octokit } from "@octokit/rest";
import fs from "fs";
import path from "path";
import child from "child_process";
import fetch from "node-fetch";
import { v4 as uuidv4 } from "uuid";

const app = express();
app.use(bodyParser.json({ limit: "10mb" }));

const GITHUB_TOKEN = process.env.GITHUB_TOKEN;
const STUDENT_SECRET = process.env.STUDENT_SECRET;
const GITHUB_USER = process.env.GITHUB_USER;

const octokit = new Octokit({ auth: GITHUB_TOKEN });

function run(cmd, cwd) {
  child.execSync(cmd, { stdio: "inherit", cwd });
}

async function postWithRetries(url, body) {
  let attempt = 0;
  while (attempt < 6) {
    try {
      const res = await fetch(url, { 
        method: "POST", 
        headers: { "Content-Type": "application/json" }, 
        body: JSON.stringify(body) 
      });
      if (res.status === 200) return;
    } catch {}
    attempt++;
    await new Promise(r => setTimeout(r, 2 ** attempt * 1000));
  }
  console.error("Failed to post to evaluation_url");
}

async function createRepoAndPush(repoName, localDir) {
  await octokit.repos.createForAuthenticatedUser({ name: repoName, private: false });
  if (!fs.existsSync(localDir)) fs.mkdirSync(localDir, { recursive: true });
  fs.writeFileSync(path.join(localDir, "index.html"), `<h1>Minimal App</h1>`);
  fs.writeFileSync(path.join(localDir, "README.md"), `# Minimal App`);
  fs.writeFileSync(path.join(localDir, "LICENSE"), `MIT License`);

  run("git init", localDir);
  run(`git config user.email "student@example.com"`, localDir);
  run(`git config user.name "Student"`, localDir);
  run("git add .", localDir);
  run("git commit -m 'initial'", localDir);
  const url = `https://${GITHUB_TOKEN}@github.com/${GITHUB_USER}/${repoName}.git`;
  run(`git remote add origin ${url}`, localDir);
  run("git branch -M main", localDir);
  run("git push -u origin main --force", localDir);

  const sha = child.execSync("git rev-parse HEAD", { cwd: localDir }).toString().trim();
  await octokit.repos.createPagesSite({ owner: GITHUB_USER, repo: repoName, source: { branch: "main", path: "/" } });
  const pages_url = `https://${GITHUB_USER}.github.io/${repoName}/`;
  return { repo_url: `https://github.com/${GITHUB_USER}/${repoName}`, commit_sha: sha, pages_url };
}

app.post("/api-endpoint", async (req, res) => {
  const payload = req.body;
  if (!payload || payload.secret !== STUDENT_SECRET) return res.status(403).json({ error: "invalid secret" });
  res.json({ ok: true }); // immediate ack

  const repoName = `${payload.task}-${uuidv4().split("-")[0]}`;
  const localDir = path.join(process.cwd(), repoName);
  const result = await createRepoAndPush(repoName, localDir);

  if (payload.evaluation_url) {
    await postWithRetries(payload.evaluation_url, { 
      email: payload.email, 
      task: payload.task, 
      round: payload.round, 
      nonce: payload.nonce, 
      ...result 
    });
  }
});

const PORT = process.env.PORT || 5000;
app.listen(PORT, () => console.log(`Running on port ${PORT}`));