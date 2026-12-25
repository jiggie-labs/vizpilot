# VizPilot's own copy of the agent service: MultiPaaS at commit 2e9c06c, with our agent and one route added (forget.py).
# The registry deletes MultiPaaS images after a day, all but the newest two. So this is our own copy, under a name where it is the
# only version and is kept. To take a newer MultiPaaS, see docs/deploy.md.
FROM us-central1-docker.pkg.dev/portfolio-demos-517703/cloud-run-source-deploy/vizpilot-agents-base:multipaas-2e9c06c@sha256:01786be6c09166c2c2b035cc3b06618d6b13894d604f3e1c3edb96e50676fb24
COPY agents.json /app/agents.json
COPY forget.py /app/forget.py
# MultiPaaS, plus POST /v1/forget for when an account is deleted
CMD ["python", "-W", "ignore", "forget.py"]
