import { Button } from "@opencode/ui/button"
import { useDialog } from "@opencode/ui/context/dialog"
import { Dialog, DialogBody, DialogFooter, DialogHeader, DialogTitle } from "@opencode/ui/dialog"
import { Divider } from "@opencode/ui/divider"
import { Select } from "@opencode/ui/select"
import { TextInput } from "@opencode/ui/text-input"
import { createStore } from "solid-js/store"
import { useLanguage } from "@/runtime/i18n/language"
import { useServerSDK } from "@/runtime/server/client"
import { formatServerError } from "@/runtime/server/errors"
import { showToast } from "@/shell/notifications/toast"
import { providerIDFromName } from "./custom-provider-id"
import { providerModePackage, type ProviderApiMode } from "./edit-dialog"

const modes: readonly ProviderApiMode[] = ["chat", "completions", "anthropic"]

export function DialogAddProvider(props: { directory?: string; taken: ReadonlySet<string> }) {
  const language = useLanguage()
  const dialog = useDialog()
  const serverSdk = useServerSDK()

  const [store, setStore] = createStore<{
    name: string
    baseURL: string
    apiKey: string
    mode: ProviderApiMode
    busy: boolean
  }>({
    name: "",
    baseURL: "",
    apiKey: "",
    mode: "chat",
    busy: false,
  })

  const valid = () => store.name.trim().length > 0 && store.baseURL.trim().length > 0

  const save = async () => {
    if (store.busy || !valid()) return

    setStore("busy", true)

    try {
      const name = store.name.trim()
      const id = providerIDFromName(name, props.taken)

      await serverSdk.api.experimental.config.update({
        providers: {
          [id]: {
            name,
            package: providerModePackage(store.mode),
            settings: { baseURL: store.baseURL.trim() },
          },
        },
      })

      const key = store.apiKey.trim()

      if (key) {
        await serverSdk.api.integration.connect.key({
          integrationID: id,
          location: props.directory ? { directory: props.directory } : undefined,
          key,
        })
      }

      dialog.close()
    } catch (error) {
      showToast({
        title: language.t("common.requestFailed"),
        description: formatServerError(error, language.t),
      })
    } finally {
      setStore("busy", false)
    }
  }

  const keyDown = (event: KeyboardEvent) => {
    if (event.key !== "Enter" || event.isComposing) return
    event.preventDefault()
    void save()
  }

  return (
    <Dialog fit class="settings-provider-dialog">
      <DialogHeader hideClose>
        <DialogTitle>{language.t("settings.providers.add.title")}</DialogTitle>
      </DialogHeader>
      <Divider />
      <DialogBody class="flex w-full min-w-0 flex-1 flex-col gap-4 px-4 pt-4 pb-2">
        <div class="flex w-full min-w-0 flex-col gap-2">
          <label for="settings-provider-add-name" class="settings-provider-dialog-label">
            {language.t("settings.providers.add.name")}
          </label>
          <TextInput
            id="settings-provider-add-name"
            type="text"
            appearance="large"
            class="!w-full self-stretch"
            spellcheck={false}
            autocapitalize="off"
            placeholder={language.t("settings.providers.add.name.placeholder")}
            value={store.name}
            disabled={store.busy}
            autofocus
            onInput={(event) => setStore("name", event.currentTarget.value)}
            onKeyDown={keyDown}
          />
        </div>
        <div class="flex w-full min-w-0 flex-col gap-2">
          <label for="settings-provider-add-base-url" class="settings-provider-dialog-label">
            {language.t("settings.providers.edit.baseURL")}
          </label>
          <TextInput
            id="settings-provider-add-base-url"
            type="text"
            appearance="large"
            class="!w-full self-stretch"
            dir="ltr"
            spellcheck={false}
            autocapitalize="off"
            placeholder={language.t("settings.providers.edit.baseURL.placeholder")}
            value={store.baseURL}
            disabled={store.busy}
            onInput={(event) => setStore("baseURL", event.currentTarget.value)}
            onKeyDown={keyDown}
          />
        </div>
        <div class="flex w-full min-w-0 flex-col gap-2">
          <label for="settings-provider-add-api-key" class="settings-provider-dialog-label">
            {language.t("settings.providers.edit.apiKey")}
          </label>
          <TextInput
            id="settings-provider-add-api-key"
            type="password"
            appearance="large"
            class="!w-full self-stretch"
            dir="ltr"
            spellcheck={false}
            autocapitalize="off"
            autocomplete="off"
            placeholder={language.t("settings.providers.add.apiKey.placeholder")}
            value={store.apiKey}
            disabled={store.busy}
            onInput={(event) => setStore("apiKey", event.currentTarget.value)}
            onKeyDown={keyDown}
          />
        </div>
        <div class="flex w-full min-w-0 flex-col gap-2">
          <label for="settings-provider-add-mode" class="settings-provider-dialog-label">
            {language.t("settings.providers.edit.mode")}
          </label>
          <Select
            id="settings-provider-add-mode"
            options={[...modes]}
            current={store.mode}
            value={(mode) => mode}
            label={(mode) => language.t(`settings.providers.edit.mode.${mode}`)}
            appearance="large"
            class="!w-full self-stretch"
            disabled={store.busy}
            onSelect={(mode) => mode && setStore("mode", mode)}
          />
        </div>
      </DialogBody>
      <DialogFooter>
        <Button variant="ghost" disabled={store.busy} onClick={() => dialog.close()}>
          {language.t("common.cancel")}
        </Button>
        <Button variant="neutral" disabled={store.busy || !valid()} onClick={() => void save()}>
          {language.t("settings.providers.add.submit")}
        </Button>
      </DialogFooter>
    </Dialog>
  )
}
