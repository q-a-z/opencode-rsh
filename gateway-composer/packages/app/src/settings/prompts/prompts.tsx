import { Badge } from "@opencode/ui/badge"
import { Button } from "@opencode/ui/button"
import { useDialog } from "@opencode/ui/context/dialog"
import { Dialog, DialogBody, DialogFooter, DialogHeader, DialogTitle } from "@opencode/ui/dialog"
import { createResource, createSignal, For, onCleanup, Show, type Component, type JSX } from "solid-js"
import { useLanguage } from "@/runtime/i18n/language"
import { useServerSDK } from "@/runtime/server/client"
import { formatServerError } from "@/runtime/server/errors"
import { showToast } from "@/shell/notifications/toast"
import { SettingsList } from "@/settings/list"
import { SettingsRow } from "@/settings/row"
import "@/settings/settings.css"

type PromptEntry = { id: string; default: string; override: string | null }

const itemCopy = {
  system: { name: "settings.prompts.item.system.name", description: "settings.prompts.item.system.description" },
  gpt: { name: "settings.prompts.item.gpt.name", description: "settings.prompts.item.gpt.description" },
  "gpt-6.2": { name: "settings.prompts.item.gpt-6.2.name", description: "settings.prompts.item.gpt-6.2.description" },
  "gpt-astra": {
    name: "settings.prompts.item.gpt-astra.name",
    description: "settings.prompts.item.gpt-astra.description",
  },
  anthropic: {
    name: "settings.prompts.item.anthropic.name",
    description: "settings.prompts.item.anthropic.description",
  },
  meta: { name: "settings.prompts.item.meta.name", description: "settings.prompts.item.meta.description" },
  trinity: { name: "settings.prompts.item.trinity.name", description: "settings.prompts.item.trinity.description" },
  "agent.explore": {
    name: "settings.prompts.item.agent.explore.name",
    description: "settings.prompts.item.agent.explore.description",
  },
  "agent.title": {
    name: "settings.prompts.item.agent.title.name",
    description: "settings.prompts.item.agent.title.description",
  },
  "agent.summary": {
    name: "settings.prompts.item.agent.summary.name",
    description: "settings.prompts.item.agent.summary.description",
  },
} as const

type PromptID = keyof typeof itemCopy

function promptCopy(id: string) {
  if (!Object.hasOwn(itemCopy, id)) return undefined

  // SAFETY: the Object.hasOwn guard above narrows `id` to a key of itemCopy.
  return itemCopy[id as PromptID]
}

function DialogEditPrompt(props: { prompt: PromptEntry; name: string }) {
  const language = useLanguage()
  const dialog = useDialog()
  const serverSdk = useServerSDK()
  const [text, setText] = createSignal(props.prompt.override ?? props.prompt.default)
  const [busy, setBusy] = createSignal(false)

  const run = async (value: string | null) => {
    if (busy()) return
    setBusy(true)

    try {
      await serverSdk.api.experimental.config.update({ prompts: { [props.prompt.id]: value } })
      dialog.close()
    } catch (error) {
      showToast({ title: language.t("common.requestFailed"), description: formatServerError(error, language.t) })
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog fit class="settings-prompt-dialog">
      <DialogHeader hideClose>
        <DialogTitle>{language.t("settings.prompts.edit.title", { name: props.name })}</DialogTitle>
      </DialogHeader>
      <DialogBody class="flex w-full min-w-0 flex-1 flex-col gap-2 px-4 pt-4 pb-2">
        <textarea
          class="settings-prompt-editor"
          dir="ltr"
          spellcheck={false}
          value={text()}
          disabled={busy()}
          onInput={(event) => setText(event.currentTarget.value)}
        />
        <span class="text-11-regular text-v2-text-text-muted">{language.t("settings.prompts.edit.defaultHint")}</span>
      </DialogBody>
      <DialogFooter>
        <Show when={props.prompt.override !== null}>
          <Button variant="ghost" disabled={busy()} onClick={() => void run(null)}>
            {language.t("common.reset")}
          </Button>
        </Show>
        <Button variant="ghost" autofocus disabled={busy()} onClick={() => dialog.close()}>
          {language.t("common.cancel")}
        </Button>
        <Button variant="neutral" disabled={busy()} onClick={() => void run(text())}>
          {language.t("common.save")}
        </Button>
      </DialogFooter>
    </Dialog>
  )
}

export const SettingsPrompts: Component<{ headerAction?: JSX.Element }> = (props) => {
  const language = useLanguage()
  const dialog = useDialog()
  const serverSdk = useServerSDK()

  const [prompts, { refetch }] = createResource(
    () => serverSdk.connection.status(),
    async (status) => {
      if (status !== "connected") return { type: "unavailable" as const }

      try {
        return { type: "ready" as const, prompts: await serverSdk.api.experimental.prompt.list() }
      } catch {
        return { type: "unavailable" as const }
      }
    },
  )

  onCleanup(serverSdk.event.on("config.updated", () => refetch()))

  const open = (entry: PromptEntry) => {
    const copy = promptCopy(entry.id)
    const name = copy ? language.t(copy.name) : entry.id
    dialog.show(() => <DialogEditPrompt prompt={entry} name={name} />)
  }

  return (
    <>
      <div class="settings-tab-header">
        <div class="settings-tab-header-row">
          <div class="flex min-w-0 flex-col gap-1">
            <h2 class="settings-tab-title">{language.t("settings.prompts.title")}</h2>
            <span class="text-11-regular text-v2-text-text-muted">{language.t("settings.prompts.description")}</span>
          </div>
          <div class="settings-tab-header-actions">{props.headerAction}</div>
        </div>
      </div>

      <div class="settings-tab-body settings-tab-body--sectioned">
        <section class="settings-section">
          <Show
            when={prompts.latest?.type === "ready"}
            fallback={<div class="settings-prompts-empty">{language.t("settings.prompts.unavailable")}</div>}
          >
            <SettingsList>
              <For each={prompts.latest?.type === "ready" ? prompts.latest.prompts : []}>
              {(entry) => {
                const copy = promptCopy(entry.id)

                return (
                  <SettingsRow
                    title={
                      <span class="flex items-center gap-2">
                        {copy ? language.t(copy.name) : entry.id}
                        <Show when={entry.override !== null}>
                          <Badge variant="neutral">{language.t("settings.prompts.modified")}</Badge>
                        </Show>
                      </span>
                    }
                    description={copy ? language.t(copy.description) : entry.id}
                  >
                    <Button size="normal" variant="ghost-muted" onClick={() => open(entry)}>
                      {language.t("common.edit")}
                    </Button>
                  </SettingsRow>
                )
              }}
              </For>
            </SettingsList>
          </Show>
        </section>
      </div>
    </>
  )
}
