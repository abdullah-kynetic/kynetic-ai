# SPEC-PH-01: Client phase mapping and pause rules

```
Module: Client phase mapping            Spec id: SPEC-PH-01
Phase: 1                                Status: draft
Checklist step: S1-18                   Known issues touched: none
Depends on: S1-10 (merged, PR 384)      Migration: 1455_client_phase_mapping.sql
```

## 1. Purpose and non-goals
Record which rollout phase (1, 2 or 3) each client is in, and which phase each of its systems belongs to, and enforce the pause rule: a Phase 1 system is never paused without the owner (a Kynetic admin); Phase 2 and 3 systems can be paused by an admin or a VA. Non-goals: stopping automations when a system is paused (later step), billing changes, any send or provider call.

## 2. Data model
`client_build_systems` gains `phase` (1 to 3, default 1), `paused_at`, `paused_by`. New table `client_phase_map` (one row per client, default Phase 1 when absent). Both are staff-write only, through `admin_client_phase_get/set`, `admin_list_system_phases`, `admin_system_phase_set` and `admin_system_pause`; the client owner reads their own rows through RLS. Every change writes an audit row.

## 3. Acceptance
| id | Criterion | Test |
|---|---|---|
| A1 | A client with no row is in Phase 1; an admin can set it to 2 and 3; values outside 1 to 3 are rejected | integration |
| A2 | A system defaults to Phase 1 and an admin can change its phase; unknown system is NOT_FOUND | integration |
| A3 | An admin can pause and resume a Phase 1 system | integration |
| A4 | A VA is refused pausing or resuming a Phase 1 system and nothing changes | integration |
| A5 | A VA can pause and resume a Phase 2 and a Phase 3 system | integration |
| A6 | Phase changes are admin only (VA and client owners refused); the app role cannot write the tables directly | integration |
| A7 | One client's phase and systems never show for another client (RLS) | integration |
| A8 | Phase and pause changes are audited with before and after | integration |
| A9 | `canPauseSystem` matches the database rule for every role and phase | unit |

## 4. Rollback
Drop `client_phase_map` and the three added columns, and the five functions.
