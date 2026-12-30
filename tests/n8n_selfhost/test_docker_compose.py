"""Static, offline checks of n8n/deploy/docker-compose.yml. Containers are never started."""
import re

import pytest
import yaml

from conftest import REPO

DEPLOY = REPO / "n8n" / "deploy"
RAW = (DEPLOY / "docker-compose.yml").read_text()
C = yaml.safe_load(RAW)
N8N, DB = C["services"]["n8n"], C["services"]["n8n-db"]


def test_exactly_two_services():
    assert set(C["services"]) == {"n8n", "n8n-db"}


def test_images_are_pinned_not_latest():
    for s in (N8N, DB):
        tag = s["image"].split(":")[1]
        assert tag != "latest" and re.match(r"^\d", tag)


def test_only_n8n_publishes_a_port_and_only_on_loopback():
    assert "ports" not in DB
    assert N8N["ports"] == ["127.0.0.1:5678:5678"]


def test_matches_caddy_upstream_and_host():
    caddy = (DEPLOY / "Caddyfile.n8n").read_text()
    assert "reverse_proxy 127.0.0.1:5678" in caddy
    assert N8N["environment"]["N8N_HOST"] in caddy
    assert N8N["environment"]["WEBHOOK_URL"] == f"https://{N8N['environment']['N8N_HOST']}/"


def test_no_literal_secrets_only_variable_references():
    env_all = {**DB["environment"], **N8N["environment"]}
    assert env_all["POSTGRES_PASSWORD"] == "${N8N_DB_PASSWORD}"
    assert env_all["DB_POSTGRESDB_PASSWORD"] == "${N8N_DB_PASSWORD}"
    assert env_all["N8N_ENCRYPTION_KEY"] == "${N8N_ENCRYPTION_KEY}"
    for k, v in env_all.items():
        if re.search(r"PASSWORD|KEY|SECRET|TOKEN", k):
            assert str(v).startswith("${"), k


def test_no_dangerous_options():
    for s in (N8N, DB):
        assert not s.get("privileged")
        assert s.get("network_mode") != "host"
        assert not any("docker.sock" in str(v) for v in s.get("volumes", []))
    assert "docker.sock" not in RAW


def test_database_health_gates_n8n_start():
    assert N8N["depends_on"]["n8n-db"]["condition"] == "service_healthy"
    assert "pg_isready" in " ".join(DB["healthcheck"]["test"])


def test_https_and_secure_cookie_and_proxy_hops():
    e = N8N["environment"]
    assert e["N8N_PROTOCOL"] == "https" and e["N8N_SECURE_COOKIE"] == "true" and e["N8N_PROXY_HOPS"] == "1"
    assert e["N8N_DIAGNOSTICS_ENABLED"] == "false"


def test_execution_pruning_enabled():
    e = N8N["environment"]
    assert e["EXECUTIONS_DATA_PRUNE"] == "true" and int(e["EXECUTIONS_DATA_MAX_AGE"]) > 0
    assert int(e["EXECUTIONS_DATA_PRUNE_MAX_COUNT"]) > 0


def test_data_volumes_match_what_backup_sh_archives():
    assert "./n8n-data:/home/node/.n8n" in N8N["volumes"]
    assert "./pgdata:/var/lib/postgresql/data" in DB["volumes"]
    backup = (DEPLOY / "backup.sh").read_text()
    assert "n8n-data" in backup  # n8n data dir archived
    assert "pg_dump" in backup  # database captured by dump, not by copying pgdata


def test_backup_container_name_matches_compose_project_and_service():
    # compose project = /opt/n8n directory name "n8n"; service "n8n-db"; replica 1.
    assert "n8n-n8n-db-1" in (DEPLOY / "backup.sh").read_text()
    assert "n8n-db" in C["services"]


def test_memory_limits_set():
    assert N8N["mem_limit"] and DB["mem_limit"]


@pytest.mark.xfail(strict=True, reason="DEFECT C1: .env.example has no N8N_DB_PASSWORD / N8N_ENCRYPTION_KEY although compose says See .env.example")
def test_every_variable_reference_is_documented_in_env_example():
    """Compose says 'See .env.example'. Expected: every ${VAR} appears there. (.env.example is read, never .env.)"""
    refs = set(re.findall(r"\$\{(\w+)\}", RAW))
    example = (REPO / ".env.example").read_text()
    missing = sorted(v for v in refs if v not in example)
    assert not missing, f"DEFECT C1: compose variables not in .env.example: {missing}"
