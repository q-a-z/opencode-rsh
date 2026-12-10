import { Button } from "@opencode/ui/button"
import { Checkbox } from "@opencode/ui/checkbox"
import { useDialog } from "@opencode/ui/context/dialog"
import { Dialog, DialogBody, DialogFooter, DialogHeader, DialogTitle } from "@opencode/ui/dialog"
import { Divider } from "@opencode/ui/divider"
import { Loader } from "@opencode/ui/loader"
import { TextInput } from "@opencode/ui/text-input"
import { createStore } from "solid-js/store"
import { createMemo, For, onMount, Show } from "solid-js"
import { useLanguage } from "@/runtime/i18n/language"
import { useServerSDK } from "@/runtime/server/client"
import { formatServerError } from "@/runtime/server/errors"
import type { Provider } from "@/runtime/server/types"
import { showToast } from "@/shell/notifications/toast"

type RemoteModel = {
  id: string
  name?: string
  known: boolean
  context?: number
  vision?: boolean
  reasoning?: boolean
}

type ModelEntry = {
  name: string
  limit?: { context: number }
  capabilities: { input: string[]; output: string[]; reasoning?: { supported: true } }
}

function formatContext(context: number) {
  if (context >= 1_000_000) return `${Math.round(context / 100_000) / 10}M`

  return `${Math.round(context / 1000)}k`
}

function groupOf(id: string) {
  return (id.split("-")[0] || id).toUpperCase()
}

export function DialogAddProviderModels(props: { provider: Provider; directory?: string }) {
  const language = useLanguage()
  const dialog = useDialog()
  const serverSdk = useServerSDK()

  const [store, setStore] = createStore<{
    loading: boolean
    saving: boolean
    models: RemoteModel[]
    custom: string[]
    selected: Set<string>
    search: string
    customID: string
    error?: string
  }>({
    loading: true,
    saving: false,
    models: [],
    custom: [],
    selected: new Set<string>(),
    search: "",
    customID: "",
  })

  const added = (id: string) => props.provider.models[id] !== undefined
  const configured = () => Object.keys(props.provider.models).length

  onMount(async () => {
    try {
      const result = await serverSdk.api.experimental.provider.models({
        providerID: props.provider.id,
        location: props.directory ? { directory: props.directory } : undefined,
      })

      setStore("models", [...result.models].sort((a, b) => a.id.localeCompare(b.id)))
    } catch (error) {
      setStore("error", formatServerError(error, language.t))
    } finally {
      setStore("loading", false)
    }
  })

  const groups = createMemo(() => {
    const query = store.search.trim().toLowerCase()

    const matches = (id: string, name?: string) =>
      !query || id.toLowerCase().includes(query) || (name ?? "").toLowerCase().includes(query)

    const remote = store.models.filter((model) => matches(model.id, model.name))

    const custom = store.custom
      .filter((id) => matches(id))
      .map((id): RemoteModel => ({ id, known: false }))

    const customIDs = new Set(store.custom)
    const map = new Map<string, RemoteModel[]>()

    for (const model of [...custom, ...remote]) {
      const key = customIDs.has(model.id) ? "CUSTOM" : groupOf(model.id)
      map.set(key, [...(map.get(key) ?? []), model])
    }

    return [...map.entries()].sort(([a], [b]) => a.localeCompare(b))
  })

  const toggle = (id: string, checked: boolean) => {
    const next = new Set(store.selected)

    if (checked) next.add(id)
    else next.delete(id)

    setStore("selected", next)
  }

  const addCustom = () => {
    const id = store.customID.trim()

    if (!id) return

    if (!store.custom.includes(id) && !store.models.some((model) => model.id === id)) {
      setStore("custom", [...store.custom, id])
    }

    if (!added(id)) toggle(id, true)

    setStore("customID", "")
  }

  const save = async () => {
    if (store.saving) return

    setStore("saving", true)

    try {
      const byID = new Map(store.models.map((model) => [model.id, model]))

      const models = Object.fromEntries(
        [...store.selected].flatMap((id): [string, ModelEntry][] => {
          if (added(id)) return []

          const model = byID.get(id)

          const entry: ModelEntry = {
            name: model?.name ?? id,
            capabilities: {
              input: model?.vision ? ["text", "image"] : ["text"],
              output: ["text"],
            },
          }

          if (model?.context) entry.limit = { context: model.context }

          if (model?.reasoning) entry.capabilities.reasoning = { supported: true }

          return [[id, entry]]
        }),
      )

      if (Object.keys(models).length > 0) {
        await serverSdk.api.experimental.config.update({
          providers: { [props.provider.id]: { models } },
        })
      }

      dialog.close()
    } catch (error) {
      showToast({
        title: language.t("common.requestFailed"),
        description: formatServerError(error, language.t),
      })
    } finally {
      setStore("saving", false)
    }
  }

  return (
    <Dialog fit class="settings-provider-dialog">
      <DialogHeader hideClose>
        <DialogTitle>{language.t("settings.providers.addModels.title", { provider: props.provider.name })}</DialogTitle>
        <Show when={configured() > 0}>
          <span class="settings-provider-models-count">
            {language.plural("settings.providers.addModels.configured", configured(), { count: configured() })}
          </span>
        </Show>
      </DialogHeader>
      <Divider />
      <DialogBody class="flex w-full min-w-0 flex-1 flex-col gap-3 px-4 pt-3 pb-2">
        <TextInput
          type="text"
          appearance="large"
          class="!w-full self-stretch"
          spellcheck={false}
          autocapitalize="off"
          placeholder={language.t("settings.providers.addModels.search.placeholder")}
          value={store.search}
          disabled={store.loading}
          onInput={(event) => setStore("search", event.currentTarget.value)}
        />
        <Show
          when={!store.loading}
          fallback={
            <div class="settings-provider-models-status" role="status">
              <Loader />
              {language.t("common.loading")}
            </div>
          }
        >
          <Show
            when={!store.error}
            fallback={
              <div class="settings-provider-models-status" role="alert">
                {store.error}
              </div>
            }
          >
            <Show
              when={groups().length > 0}
              fallback={
                <div class="settings-provider-models-status">{language.t("settings.providers.addModels.empty")}</div>
              }
            >
              <div class="settings-provider-models-list" data-scrollable>
                <For each={groups()}>
                  {([group, models]) => (
                    <div class="settings-provider-models-group">
                      <div class="settings-provider-models-heading">{group}</div>
                      <For each={models}>
                        {(model) => (
                          <Checkbox
                            appearance="compact"
                            class="settings-provider-models-row"
                            checked={added(model.id) || store.selected.has(model.id)}
                            disabled={added(model.id) || store.saving}
                            onChange={(checked) => toggle(model.id, checked)}
                          >
                            <span class="settings-provider-models-text">
                              <span class="settings-provider-models-title">
                                <span class="settings-provider-models-id truncate">{model.id}</span>
                                <Show when={model.name && model.name !== model.id}>
                                  <span class="settings-provider-models-name truncate">{model.name}</span>
                                </Show>
                              </span>
                              <span class="settings-provider-models-meta">
                                {model.context ? formatContext(model.context) : ""}
                                {model.vision ? ` · ${language.t("settings.providers.addModels.vision")}` : ""}
                                {model.reasoning ? ` · ${language.t("settings.providers.addModels.reasoning")}` : ""}
                              </span>
                            </span>
                          </Checkbox>
                        )}
                      </For>
                    </div>
                  )}
                </For>
              </div>
            </Show>
          </Show>
        </Show>
        <TextInput
          type="text"
          appearance="large"
          class="!w-full self-stretch"
          dir="ltr"
          spellcheck={false}
          autocapitalize="off"
          placeholder={language.t("settings.providers.addModels.custom.placeholder")}
          value={store.customID}
          disabled={store.loading || store.saving}
          onInput={(event) => setStore("customID", event.currentTarget.value)}
          onKeyDown={(event) => {
            if (event.key !== "Enter" || event.isComposing) return
            event.preventDefault()
            addCustom()
          }}
        />
      </DialogBody>
      <DialogFooter>
        <Button variant="ghost" autofocus disabled={store.saving} onClick={() => dialog.close()}>
          {language.t("common.cancel")}
        </Button>
        <Button
          variant="neutral"
          disabled={store.loading || store.saving || store.selected.size === 0}
          onClick={() => void save()}
        >
          {language.plural("settings.providers.addModels.add", store.selected.size, { count: store.selected.size })}
        </Button>
      </DialogFooter>
    </Dialog>
  )
}
