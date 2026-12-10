import { Button } from "@opencode/ui/button"
import { useDialog } from "@opencode/ui/context/dialog"
import { Dialog, DialogBody, DialogFooter, DialogHeader, DialogTitle } from "@opencode/ui/dialog"
import { Divider } from "@opencode/ui/divider"
import { Select } from "@opencode/ui/select"
import { TextInput } from "@opencode/ui/text-input"
import { createStore } from "solid-js/store"
import { Option, Schema } from "effect"
import { useLanguage } from "@/runtime/i18n/language"
import { useServerSDK } from "@/runtime/server/client"
import { formatServerError } from "@/runtime/server/errors"
import type { Provider } from "@/runtime/server/types"
import { showToast } from "@/shell/notifications/toast"

export type ProviderApiMode = "chat" | "completions" | "anthropic"

const modes: readonly ProviderApiMode[] = ["chat", "completions", "anthropic"]

/** The API mode a provider package speaks. */
export function providerApiMode(pkg: string | undefined): ProviderApiMode {
  if (pkg?.includes("anthropic")) return "anthropic"

  if (pkg === "@opencode/ai/providers/openai-compatible-responses") return "chat"

  return "completions"
}

/** The provider package that speaks an API mode. */
export function providerModePackage(mode: ProviderApiMode) {
  if (mode === "anthropic") return "@opencode/ai/providers/anthropic-compatible"

  if (mode === "chat") return "@opencode/ai/providers/openai-compatible-responses"

  return "@opencode/ai/providers/openai-compatible"
}

export function DialogEditProvider(props: { provider: Provider; directory?: string }) {
  const language = useLanguage()
  const dialog = useDialog()
  const serverSdk = useServerSDK()

  // The mode the provider's current package speaks, kept beside the store so a save can tell a chosen
  // mode from one the dialog only opened with.
  const openingMode = providerApiMode(props.provider.package)

  const [store, setStore] = createStore({
    baseURL: Option.getOrElse(Schema.decodeUnknownOption(Schema.String)(props.provider.options.baseURL), () => ""),
    apiKey: "",
    mode: openingMode,
    busy: false,
  })

  const location = () => (props.directory ? { directory: props.directory } : undefined)

  const save = async () => {
    if (store.busy) return

    setStore("busy", true)

    try {
      // Only a changed mode means a new package. providerApiMode reads every package it does not
      // recognise as completions, so writing it on every save would turn a native provider
      // (@opencode/ai/providers/anthropic, openai, google, groq, or none at all) into its *-compatible
      // shim just for opening Edit and pressing Save: it changes the SDK that provider and every model
      // under it loads, and it breaks OAuth connections whose shim needs a base URL and key that OAuth
      // never set. An omitted package leaves the config entry alone.
      const pkg = store.mode === openingMode ? undefined : providerModePackage(store.mode)

      await serverSdk.api.experimental.config.update({
        providers: {
          [props.provider.id]: {
            package: pkg,
            settings: { baseURL: store.baseURL.trim() || null },
          },
        },
      })
      const key = store.apiKey.trim()

      if (key) {
        await serverSdk.api.integration.connect.key({
          integrationID: props.provider.integrationID ?? props.provider.id,
          location: location(),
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
        <DialogTitle>{language.t("settings.providers.edit.title", { provider: props.provider.name })}</DialogTitle>
      </DialogHeader>
      <Divider />
      <DialogBody class="flex w-full min-w-0 flex-1 flex-col gap-4 px-4 pt-4 pb-2">
        <div class="flex w-full min-w-0 flex-col gap-2">
          <label for="settings-provider-base-url" class="settings-provider-dialog-label">
            {language.t("settings.providers.edit.baseURL")}
          </label>
          <TextInput
            id="settings-provider-base-url"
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
          <label for="settings-provider-api-key" class="settings-provider-dialog-label">
            {language.t("settings.providers.edit.apiKey")}
          </label>
          <TextInput
            id="settings-provider-api-key"
            type="password"
            appearance="large"
            class="!w-full self-stretch"
            dir="ltr"
            spellcheck={false}
            autocapitalize="off"
            autocomplete="off"
            placeholder={language.t("settings.providers.edit.apiKey.placeholder")}
            value={store.apiKey}
            disabled={store.busy}
            onInput={(event) => setStore("apiKey", event.currentTarget.value)}
            onKeyDown={keyDown}
          />
        </div>
        <div class="flex w-full min-w-0 flex-col gap-2">
          <label for="settings-provider-mode" class="settings-provider-dialog-label">
            {language.t("settings.providers.edit.mode")}
          </label>
          <Select
            id="settings-provider-mode"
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
        <Button variant="ghost" autofocus disabled={store.busy} onClick={() => dialog.close()}>
          {language.t("common.cancel")}
        </Button>
        <Button variant="neutral" disabled={store.busy} onClick={() => void save()}>
          {language.t("common.save")}
        </Button>
      </DialogFooter>
    </Dialog>
  )
}
