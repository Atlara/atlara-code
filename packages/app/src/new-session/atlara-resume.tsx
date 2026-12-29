// ATLARA: "Pick up where you left off" under the message box: the last sessions, and what each one waits for.
import { Button } from "@opencode/ui/button"
import { displayName } from "@opencode/ui/project-avatar"
import { useQuery } from "@tanstack/solid-query"
import type { SessionInfo } from "@opencode/client/promise"
import { createMemo, For, Show } from "solid-js"
import { homeSessionsQuery } from "@/home/sessions/queries"
import { useLanguage } from "@/runtime/i18n/language"
import { useServer } from "@/runtime/server/current"
import { projectSettingsKey, useSettings } from "@/settings/model"
import { sessionRequests, sessionStatus } from "@/shell/layout/project-avatar-state"
import { createProjectSessionActions } from "@/shell/tabs/project-sessions"
import { getRelativeTime } from "@/shell/time"
import { mergeSidebarSessions } from "@/shell/titlebar/sidebar-sessions"
import { sessionTabTitle } from "@/shell/titlebar/tab-title"

const SHOWN = 3

export function AtlaraResume() {
  const language = useLanguage()
  const server = useServer()
  const settings = useSettings()
  const actions = createProjectSessionActions()
  const query = useQuery(() => homeSessionsQuery(server.conn, server.ctx))

  const sessions = createMemo(() => {
    const data = server.ctx.data.session
    // Reading `data` while the list loads would suspend the whole screen.
    const recent = query.isSuccess ? query.data() : []

    return data
      .apply(mergeSidebarSessions(recent, data.known()))
      .filter((session) => !session.parentID && session.time.archived === undefined)
      .toSorted((a, b) => b.time.updated - a.time.updated)
      .slice(0, SHOWN)
  })

  const autoApprove = (session: SessionInfo) =>
    settings.permissions.autoApproves(projectSettingsKey(server.ctx.sdk.scope, session.projectID))

  const planReady = (session: SessionInfo) =>
    sessionRequests(server.ctx, session.id, true, autoApprove(session)).form?.metadata?.kind === "atlara.plan-approval"

  const status = (session: SessionInfo) =>
    sessionStatus(server.ctx, session.id, { root: true, autoApprove: autoApprove(session), snapshot: session })

  const detail = (session: SessionInfo) => {
    if (planReady(session)) return language.t("session.resume.planReady")
    const value = status(session)

    if (value === "input" || value === "running" || value === "failed")
      return language.t(`sidebar.view.status.${value}`)

    return getRelativeTime(new Date(session.time.updated).toISOString(), language.t, language.intl())
  }

  const directory = (session: SessionInfo) =>
    server.ctx.projects.forSession(session)?.worktree ?? session.location.directory

  return (
    <Show when={sessions().length > 0}>
      <section data-component="atlara-resume" aria-labelledby="atlara-resume-title">
        <h2 id="atlara-resume-title">{language.t("session.resume.title")}</h2>
        <ul>
          <For each={sessions()}>
            {(session) => (
              <li>
                <div class="flex min-w-0 flex-1 flex-col">
                  <span data-slot="atlara-resume-name" class="truncate" dir="auto">
                    {sessionTabTitle(session.title, language.t("session.tab.session"))}
                  </span>
                  <span data-slot="atlara-resume-project" class="truncate" dir="auto">
                    {displayName(server.ctx.projects.forSession(session) ?? { worktree: session.location.directory })}
                  </span>
                </div>
                <span data-slot="atlara-resume-detail" data-status={status(session)}>
                  {detail(session)}
                </span>
                <Button
                  type="button"
                  variant={planReady(session) ? "contrast" : "neutral"}
                  size="large"
                  onClick={() => actions.openProjectSession(server.conn, directory(session), session)}
                >
                  {language.t(planReady(session) ? "session.resume.reviewPlan" : "common.open")}
                </Button>
              </li>
            )}
          </For>
        </ul>
      </section>
    </Show>
  )
}
