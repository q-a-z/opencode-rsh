import { ScrollBoxRenderable, TextareaRenderable } from "@opentui/core"
import { useTerminalDimensions } from "@opentui/solid"
import type {
  ConnectionInfo,
  IntegrationCommandConnectOutput,
  IntegrationInfo,
  IntegrationOauthConnectOutput,
  IntegrationOAuthMethod,
  FormAnswer,
  FormField,
  FormFields,
  FormValue,
  LocationRef,
} from "@opencode/client"
import { openUrl } from "@opencode/util/open"
import { createEffect, createMemo, createSignal, For, onCleanup, onMount, Show } from "solid-js"
import { createStore } from "solid-js/store"
import { useNewDesigns } from "../config"
import { useClipboard } from "../context/clipboard"
import { useData } from "../context/data"
import { useClient } from "../context/client"
import { Keymap } from "../context/keymap"
import { useLocation } from "../context/location"
import { useTheme } from "../context/theme"
import {
  DIALOG_INSET,
  DIALOG_LIST_INSET,
  DialogBleed,
  DialogFooter,
  DialogHeader,
  DialogLayout,
  useDialog,
} from "../ui/dialog"
import { DialogPrompt } from "../ui/dialog-prompt"
import { DialogSelect } from "../ui/dialog-select"
import { Link } from "../ui/link"
import { useToast } from "../ui/toast"
import { errorMessage } from "../util/error"
import {
  formInitialValues,
  formLabel,
  formRows,
  formSelected,
  formToggleMultiselect,
  formValidateValue,
  type FormAnswerField,
} from "../util/form"

const INTEGRATION_PRIORITY: Record<string, number> = {
  opencode: 0,
  "opencode-go": 1,
  "google-ai-plan": 2,
  openai: 3,
  anthropic: 4,
  "claude-agent": 5,
  "github-copilot": 6,
  google: 7,
}

type ConnectMethod = Exclude<IntegrationInfo["methods"][number], { type: "env" }>
type IntegrationAttempt = IntegrationOauthConnectOutput["data"]
type CommandAttempt = IntegrationCommandConnectOutput["data"]
type OnIntegrationConnected = (integrationID?: string) => void
const CANCELLED = Symbol("cancelled")
const CUSTOM = Symbol("custom")
const OPEN = Symbol("open")
const SUBMIT = Symbol("submit")
// Device-flow codes such as "R283-GOUEO"; when present they are copied instead of the URL.
const OAUTH_CODE = /[A-Z0-9]{4}-[A-Z0-9]{4,5}/

// OpenCode Go connects through OpenCode, so it's only listed for people who already saved a Go key.
export function integrationOptions(list: IntegrationInfo[]) {
  return list
    .filter((integration) => integration.id !== "opencode-go" || credentialConnections(integration).length > 0)
    .toSorted(
      (a, b) =>
        (INTEGRATION_PRIORITY[a.id] ?? 99) - (INTEGRATION_PRIORITY[b.id] ?? 99) ||
        a.name.localeCompare(b.name) ||
        a.id.localeCompare(b.id),
    )
}

export function connectMethods(integration: IntegrationInfo): ConnectMethod[] {
  return integration.methods
    .filter((method): method is ConnectMethod => method.type !== "env")
    .toSorted((a, b) => Number(a.type === "key") - Number(b.type === "key"))
}

export function credentialConnections(integration: IntegrationInfo) {
  return integration.connections.filter(
    (connection): connection is Extract<ConnectionInfo, { type: "credential" }> => connection.type === "credential",
  )
}

// A count keeps several long labels from squeezing the integration name off the row.
export function connectionSummary(integration: IntegrationInfo) {
  const connections = integration.connections
  if (connections.length > 1) return `${connections.length} connections`
  const connection = connections[0]
  if (!connection) return ""
  return connection.type === "credential" ? connection.label : `$${connection.name}`
}

export function DialogIntegration(
  props: { onConnected?: OnIntegrationConnected; integrationID?: string; autoConnect?: boolean } = {},
) {
  const data = useData()
  const currentLocation = useLocation()
  const dialog = useDialog()
  const client = useClient()
  const toast = useToast()
  const theme = useTheme().surface("dialog")
  const location = currentLocation.ref ?? data.location.default()
  // The MCP dialog signs its servers in through `integrationID`; the connect menu leaves them to it.
  const integrations = createMemo(() =>
    integrationOptions(data.location.integration.list(location) ?? []).filter((integration) =>
      props.integrationID === undefined
        ? integration.metadata?.source !== "mcp"
        : integration.id === props.integrationID,
    ),
  )

  createEffect(() => {
    if (!props.autoConnect) return
    const integration = integrations()[0]
    if (!integration) return
    const methods = connectMethods(integration)
    if (credentialConnections(integration).length) {
      manageConnections(integration, methods, location, dialog, props.onConnected)
      return
    }
    selectMethod(integration, methods, location, dialog, props.onConnected)
  })

  const options = createMemo(() => {
    return [
      ...integrations().map((integration) => {
        const methods = connectMethods(integration)
        const credentials = credentialConnections(integration)
        let category = "Services"
        if (integration.id in INTEGRATION_PRIORITY) category = "Popular"
        const status = integration.connections[0]?.status
        return {
          title: integration.name,
          value: integration.id,
          // Matches the ID too, so "google" finds the Google integration that shows as "Gemini API key".
          searchText: integration.id,
          description: methods.length === 0 ? "Environment only" : undefined,
          footer: status ? "Sign in required →" : connectionSummary(integration) || undefined,
          footerColor: status ? theme.text.feedback.warning.base : undefined,
          category,
          disabled: methods.length === 0 && credentials.length === 0,
          gutter:
            integration.connections.length > 0 && !status
              ? () => <text fg={theme.text.feedback.success.base}>✓</text>
              : undefined,
          onSelect: () => {
            if (credentials.length) return manageConnections(integration, methods, location, dialog, props.onConnected)
            return selectMethod(integration, methods, location, dialog, props.onConnected)
          },
        }
      }),
      // A custom provider is written to the config and gets its key through the integration the config creates.
      ...(props.integrationID === undefined
        ? [
            {
              title: "Add custom provider",
              value: "__custom__",
              category: "Services",
              onSelect: () => void addCustomProvider(location, data, dialog, client, toast),
            },
          ]
        : []),
    ]
  })

  return (
    <DialogSelect
      title="Connect an integration"
      options={options()}
      emptyView={
        <box paddingLeft={DIALOG_LIST_INSET} paddingRight={DIALOG_LIST_INSET}>
          <text fg={theme.text.muted}>No integrations available</text>
        </box>
      }
      noMatchView={
        <box paddingLeft={DIALOG_LIST_INSET} paddingRight={DIALOG_LIST_INSET}>
          <text fg={theme.text.muted}>No integrations found</text>
        </box>
      }
    />
  )
}

function manageConnections(
  integration: IntegrationInfo,
  methods: ConnectMethod[],
  location: LocationRef,
  dialog: ReturnType<typeof useDialog>,
  onConnected?: OnIntegrationConnected,
) {
  dialog.replace(() => {
    const data = useData()
    const client = useClient()
    const toast = useToast()
    const theme = useTheme().surface("dialog")
    const shortcuts = Keymap.useShortcuts()
    const newDesigns = useNewDesigns()
    const [deleting, setDeleting] = createSignal<string>()
    const [selected, setSelected] = createSignal(methods.length ? "add" : credentialConnections(integration)[0]?.id)
    const current = createMemo(() =>
      data.location.integration.list(location)?.find((item) => item.id === integration.id),
    )

    return (
      <DialogSelect
        title={integration.name}
        current={credentialConnections(current() ?? integration)[0]?.id}
        focusCurrent={false}
        preserveSelection
        onMove={(option) => {
          setSelected(option.value)
          setDeleting(undefined)
        }}
        options={[
          ...(methods.length
            ? [
                {
                  title: "Add account",
                  value: "add",
                  onSelect: () => selectMethod(current() ?? integration, methods, location, dialog, onConnected),
                },
              ]
            : []),
          ...credentialConnections(current() ?? integration)
            .toSorted((a, b) => a.label.localeCompare(b.label) || a.id.localeCompare(b.id))
            .map((connection) => {
              const confirming = deleting() === connection.id
              return {
                title: confirming
                  ? `Press ${shortcuts.get("dialog.integration.delete")} again to confirm`
                  : connection.label,
                value: connection.id,
                footer: connection.status ? "Sign in required →" : undefined,
                footerColor: connection.status ? theme.text.feedback.warning.base : undefined,
                category: "Connected accounts",
                bg: confirming ? theme.background.action.destructive.focused : undefined,
                fg: confirming ? theme.text.action.destructive.focused : undefined,
                onSelect: () => {
                  if (connection.status?.url) return void openUrl(connection.status.url).catch(toast.error)
                  if (connection.status)
                    return selectMethod(current() ?? integration, methods, location, dialog, onConnected)
                  if (credentialConnections(current() ?? integration)[0]?.id === connection.id) return
                  void client.api.credential.activate({ credentialID: connection.id }).catch(toast.error)
                },
              }
            }),
        ]}
        actions={[
          {
            command: "dialog.integration.test",
            title: "test connection",
            selection: "none",
            onTrigger: () => {
              const providerID = providerFor(data, integration, location)?.id ?? integration.id
              void client.api.experimental.provider
                .test({ providerID, location: locationQuery(location) })
                .then((result) =>
                  result.ok
                    ? toast.show({ variant: "success", message: `${integration.name} connection succeeded` })
                    : toast.show({
                        variant: "error",
                        message: `${integration.name} connection failed${result.error ? `: ${result.error}` : ""}`,
                      }),
                )
                .catch(toast.error)
            },
          },
          {
            command: "dialog.integration.edit",
            title: "edit settings",
            selection: "none",
            onTrigger: () => void editProvider(integration, location, data, dialog, client, toast),
          },
          {
            command: "dialog.integration.models",
            title: "add models",
            selection: "none",
            onTrigger: () => void addProviderModels(integration, location, data, dialog, client, toast),
          },
          {
            command: "dialog.integration.rename",
            title: "rename",
            hidden: selected() === "add",
            disabled: (option) => !option || option.value === "add",
            onTrigger: (option) => {
              dialog.replace(() => (
                <DialogPrompt
                  title="Rename account"
                  placeholder="Account name"
                  value={
                    credentialConnections(current() ?? integration).find((item) => item.id === option.value)?.label
                  }
                  onConfirm={(value) => {
                    const label = value.trim()
                    if (!label) return
                    void client.api.credential
                      .update({ credentialID: option.value, label })
                      .then(() => manageConnections(integration, methods, location, dialog, onConnected))
                      .catch(toast.error)
                  }}
                />
              ))
            },
          },
          {
            command: "dialog.integration.delete",
            title: newDesigns() ? "remove account" : "delete",
            hidden: selected() === "add",
            disabled: (option) => !option || option.value === "add",
            onTrigger: (option) => {
              if (deleting() !== option.value) return setDeleting(option.value)
              const final = credentialConnections(current() ?? integration).length === 1
              void client.api.credential
                .remove({ credentialID: option.value })
                .then(() => {
                  setDeleting(undefined)
                  if (!final) return
                  toast.show({ variant: "success", message: `Disconnected ${integration.name}` })
                  dialog.clear()
                })
                .catch((error) => {
                  setDeleting(undefined)
                  toast.error(error)
                })
            },
          },
        ]}
      />
    )
  })
}

function selectMethod(
  integration: IntegrationInfo,
  methods: ConnectMethod[],
  location: LocationRef,
  dialog: ReturnType<typeof useDialog>,
  onConnected?: OnIntegrationConnected,
) {
  if (methods.length === 1) return openMethod(integration, methods[0], location, dialog, onConnected)
  dialog.replace(() => {
    const newDesigns = useNewDesigns()
    return (
      <DialogSelect
        title={`Connect ${integration.name}`}
        renderFilter={!newDesigns()}
        options={methods.map((method) => ({
          title: method.type === "key" ? (method.label ?? "API key") : method.label,
          value: method.type === "key" ? "key" : method.id,
          onSelect: () => openMethod(integration, method, location, dialog, onConnected),
        }))}
      />
    )
  })
}

function openMethod(
  integration: IntegrationInfo,
  method: ConnectMethod,
  location: LocationRef,
  dialog: ReturnType<typeof useDialog>,
  onConnected?: OnIntegrationConnected,
) {
  if (method.type === "key") {
    void beginKey(integration, method, location, dialog, onConnected)
    return
  }
  if (method.type === "command") {
    dialog.replace(() => (
      <CommandStarting integration={integration} method={method} location={location} onConnected={onConnected} />
    ))
    return
  }
  if (method.type === "external") {
    void beginExternal(integration, method, location, dialog, onConnected)
    return
  }
  void beginOAuth(integration, method, location, dialog, onConnected)
}

async function beginExternal(
  integration: IntegrationInfo,
  method: Extract<ConnectMethod, { type: "external" }>,
  location: LocationRef,
  dialog: ReturnType<typeof useDialog>,
  onConnected?: OnIntegrationConnected,
) {
  const answer = method.form ? await formAnswer(dialog, method.label, method.form) : undefined
  if (answer === null) return
  dialog.replace(() => (
    <ExternalStarting
      integration={integration}
      method={method}
      location={location}
      answer={answer}
      onConnected={onConnected}
    />
  ))
}

function ExternalStarting(props: {
  integration: IntegrationInfo
  method: Extract<ConnectMethod, { type: "external" }>
  location: LocationRef
  answer?: FormAnswer
  onConnected?: OnIntegrationConnected
}) {
  const data = useData()
  const dialog = useDialog()
  const client = useClient()
  const toast = useToast()

  onMount(() => {
    void client.api.integration.connect
      .external({
        integrationID: props.integration.id,
        location: locationQuery(props.location),
        methodID: props.method.id,
        ...(props.answer ? { answer: props.answer } : {}),
      })
      .then(() => connected(props.integration, props.location, data, dialog, toast, props.onConnected))
      .catch((cause) => {
        toast.show({ variant: "error", message: errorMessage(cause) })
        dialog.clear()
      })
  })
  return <OAuthView title={props.method.label} message="Connecting…" />
}

async function beginKey(
  integration: IntegrationInfo,
  method: Extract<ConnectMethod, { type: "key" }>,
  location: LocationRef,
  dialog: ReturnType<typeof useDialog>,
  onConnected?: OnIntegrationConnected,
) {
  const answer = method.form
    ? await formAnswer(dialog, method.label ?? `Connect ${integration.name}`, method.form)
    : undefined
  if (answer === null) return
  dialog.replace(() => (
    <KeyMethod
      integration={integration}
      method={method}
      location={location}
      answer={answer}
      onConnected={onConnected}
    />
  ))
}

function CommandStarting(props: {
  integration: IntegrationInfo
  method: Extract<ConnectMethod, { type: "command" }>
  location: LocationRef
  onConnected?: OnIntegrationConnected
}) {
  const dialog = useDialog()
  const client = useClient()
  const toast = useToast()
  let closed = false
  let handedOff = false

  onMount(() => {
    void client.api.integration.command
      .connect({
        integrationID: props.integration.id,
        methodID: props.method.id,
        location: locationQuery(props.location),
      })
      .then((result) => {
        if (closed) {
          void client.api.integration.command.cancel({
            integrationID: props.integration.id,
            attemptID: result.data.attemptID,
            location: locationQuery(props.location),
          })
          return
        }
        handedOff = true
        dialog.replace(() => (
          <CommandPending
            integration={props.integration}
            title={props.method.label}
            attempt={result.data}
            location={props.location}
            onConnected={props.onConnected}
          />
        ))
      })
      .catch((cause) => {
        if (closed) return
        toast.show({ variant: "error", message: errorMessage(cause) })
        dialog.clear()
      })
  })
  onCleanup(() => {
    if (!handedOff) closed = true
  })

  return <CommandView title={props.method.label} output="" message="Starting command…" />
}

function CommandPending(props: {
  integration: IntegrationInfo
  title: string
  attempt: CommandAttempt
  location: LocationRef
  onConnected?: OnIntegrationConnected
}) {
  const data = useData()
  const dialog = useDialog()
  const client = useClient()
  const toast = useToast()
  const [output, setOutput] = createSignal("")
  let timer: ReturnType<typeof setTimeout> | undefined
  let settled = false

  const poll = () => {
    void client.api.integration.command
      .status({
        integrationID: props.integration.id,
        attemptID: props.attempt.attemptID,
        location: locationQuery(props.location),
      })
      .then((result) => {
        const status = result.data
        if (status.status === "pending") {
          setOutput(status.message ?? "")
          timer = setTimeout(poll, 500)
          return
        }
        settled = true
        if (status.status === "complete") {
          void connected(props.integration, props.location, data, dialog, toast, props.onConnected)
          return
        }
        toast.show({
          variant: "error",
          message: status.status === "failed" ? status.message : "Authentication expired",
        })
        dialog.clear()
      })
      .catch((cause) => {
        settled = true
        toast.show({ variant: "error", message: errorMessage(cause) })
        dialog.clear()
      })
  }

  onMount(poll)
  onCleanup(() => {
    if (timer) clearTimeout(timer)
    if (settled) return
    void client.api.integration.command.cancel({
      integrationID: props.integration.id,
      attemptID: props.attempt.attemptID,
      location: locationQuery(props.location),
    })
  })

  return <CommandView title={props.title} output={output()} message="Waiting for command to finish…" />
}

function CommandView(props: { title: string; output: string; message: string }) {
  const dialog = useDialog()
  const theme = useTheme().surface("dialog")
  const overlayTheme = useTheme()
  onMount(() => dialog.setSize("large"))
  return (
    <DialogLayout header={<DialogHeader title={props.title} closeLabel="esc close" />}>
      <box gap={1}>
        <DialogBleed>
          <box
            backgroundColor={overlayTheme.background.raised.high}
            paddingLeft={DIALOG_INSET}
            paddingRight={DIALOG_INSET}
            paddingTop={1}
            paddingBottom={1}
          >
            <text fg={overlayTheme.text.base}>{props.output.trim()}</text>
          </box>
        </DialogBleed>
        <text fg={theme.text.muted}>{props.message}</text>
      </box>
    </DialogLayout>
  )
}

function KeyMethod(props: {
  integration: IntegrationInfo
  method: Extract<ConnectMethod, { type: "key" }>
  location: LocationRef
  answer?: FormAnswer
  onConnected?: OnIntegrationConnected
}) {
  const data = useData()
  const dialog = useDialog()
  const client = useClient()
  const toast = useToast()
  const theme = useTheme().surface("dialog")
  const [error, setError] = createSignal<string>()

  return (
    <DialogPrompt
      title={props.method.label ?? `Connect ${props.integration.name}`}
      placeholder="API key"
      onConfirm={(key) => {
        if (!key) return
        void client.api.integration.connect
          .key({
            integrationID: props.integration.id,
            location: locationQuery(props.location),
            key,
            ...(props.answer ? { answer: props.answer } : {}),
          })
          .then(() => connected(props.integration, props.location, data, dialog, toast, props.onConnected))
          .catch((cause) => setError(errorMessage(cause)))
      }}
      description={() => (
        <Show when={error()}>{(value) => <text fg={theme.text.feedback.error.base}>{value()}</text>}</Show>
      )}
    />
  )
}

async function beginOAuth(
  integration: IntegrationInfo,
  method: IntegrationOAuthMethod,
  location: LocationRef,
  dialog: ReturnType<typeof useDialog>,
  onConnected?: OnIntegrationConnected,
) {
  const answer = method.form ? await formAnswer(dialog, method.label, method.form) : undefined
  if (answer === null) return
  dialog.replace(() => (
    <OAuthStarting
      integration={integration}
      method={method}
      location={location}
      answer={answer}
      onConnected={onConnected}
    />
  ))
}

function OAuthStarting(props: {
  integration: IntegrationInfo
  method: IntegrationOAuthMethod
  location: LocationRef
  answer?: FormAnswer
  onConnected?: OnIntegrationConnected
}) {
  const dialog = useDialog()
  const client = useClient()
  const toast = useToast()

  onMount(() => {
    void client.api.integration.oauth
      .connect({
        integrationID: props.integration.id,
        location: locationQuery(props.location),
        methodID: props.method.id,
        ...(props.answer ? { answer: props.answer } : {}),
      })
      .then((result) => {
        if (result.data.mode === "code") {
          dialog.replace(() => (
            <OAuthCode
              integration={props.integration}
              title={props.method.label}
              attempt={result.data}
              location={props.location}
              onConnected={props.onConnected}
            />
          ))
          return
        }
        dialog.replace(() => (
          <OAuthAuto
            integration={props.integration}
            title={props.method.label}
            attempt={result.data}
            location={props.location}
            onConnected={props.onConnected}
          />
        ))
      })
      .catch((cause) => {
        toast.show({ variant: "error", message: errorMessage(cause) })
        dialog.clear()
      })
  })

  return <OAuthView title={props.method.label} message="Starting authorization…" />
}

function OAuthAuto(props: {
  integration: IntegrationInfo
  title: string
  attempt: IntegrationAttempt
  location: LocationRef
  onConnected?: OnIntegrationConnected
}) {
  const data = useData()
  const dialog = useDialog()
  const client = useClient()
  const toast = useToast()
  const clipboard = useClipboard()
  const newDesigns = useNewDesigns()
  const theme = useTheme().surface("dialog")
  let timer: ReturnType<typeof setTimeout> | undefined
  let settled = false

  const open = () => {
    openUrl(props.attempt.url).catch(() =>
      toast.show({
        message: "Could not open the browser. Copy the URL and continue manually.",
        variant: "error",
      }),
    )
  }

  const copy = () => {
    const value = props.attempt.instructions.match(OAUTH_CODE)?.[0] ?? props.attempt.url
    clipboard
      .write(value)
      .then(() => toast.show({ message: "Copied to clipboard", variant: "info" }))
      .catch(toast.error)
  }

  const [error, setError] = createSignal<string>()
  const paste = (value: string) => {
    if (!value.trim()) return open()
    setError(undefined)
    void client.api.integration.oauth
      .complete({
        integrationID: props.integration.id,
        attemptID: props.attempt.attemptID,
        location: locationQuery(props.location),
        code: value,
      })
      .catch((cause) => setError(errorMessage(cause)))
  }

  Keymap.createLayer(() => ({
    mode: "modal",
    // The paste prompt owns typing and Enter.
    enabled: !props.attempt.paste,
    commands: [
      { bind: newDesigns() ? "return" : "o", title: "Open authorization URL", group: "Dialog", run: open },
      { bind: "c", title: "Copy authorization details", group: "Dialog", run: copy },
    ],
  }))

  const poll = () => {
    void client.api.integration.oauth
      .status({
        integrationID: props.integration.id,
        attemptID: props.attempt.attemptID,
        location: locationQuery(props.location),
      })
      .then((result) => {
        const status = result.data
        if (status.status === "pending") {
          timer = setTimeout(poll, 500)
          return
        }
        settled = true
        if (status.status === "complete") {
          void connected(props.integration, props.location, data, dialog, toast, props.onConnected)
          return
        }
        toast.show({ variant: "error", message: status.status === "failed" ? status.message : "Authorization expired" })
        dialog.clear()
      })
      .catch((cause) => {
        settled = true
        toast.show({ variant: "error", message: errorMessage(cause) })
        dialog.clear()
      })
  }

  onMount(poll)
  onCleanup(() => {
    if (timer) clearTimeout(timer)
    if (settled) return
    void client.api.integration.oauth.cancel({
      integrationID: props.integration.id,
      attemptID: props.attempt.attemptID,
      location: locationQuery(props.location),
    })
  })

  return (
    <Show
      when={props.attempt.paste}
      fallback={
        <OAuthView
          title={props.title}
          url={props.attempt.url}
          instructions={props.attempt.instructions}
          message="Waiting for authorization…"
          onCopy={copy}
          onOpen={open}
        />
      }
    >
      <DialogPrompt
        title={props.title}
        placeholder="Redirect URL"
        onConfirm={paste}
        actions={[
          {
            title: "copy link",
            command: "dialog.integration.copy",
            commandTitle: "Copy authorization link",
            onTrigger: copy,
          },
        ]}
        description={() => (
          <box gap={1}>
            <text fg={theme.text.muted}>{props.attempt.instructions}</text>
            <Link href={props.attempt.url} fg={theme.markdown.link} />
            <text fg={theme.text.muted}>
              Waiting for authorization… Press enter to open the link. If the browser can't reach this machine, paste
              the URL it was redirected to.
            </text>
            <Show when={error()}>{(value) => <text fg={theme.text.feedback.error.base}>{value()}</text>}</Show>
          </box>
        )}
      />
    </Show>
  )
}

function OAuthCode(props: {
  integration: IntegrationInfo
  title: string
  attempt: IntegrationAttempt
  location: LocationRef
  onConnected?: OnIntegrationConnected
}) {
  const data = useData()
  const dialog = useDialog()
  const client = useClient()
  const toast = useToast()
  const theme = useTheme().surface("dialog")
  const [error, setError] = createSignal<string>()
  let settled = false

  onCleanup(() => {
    if (settled) return
    void client.api.integration.oauth.cancel({
      integrationID: props.integration.id,
      attemptID: props.attempt.attemptID,
      location: locationQuery(props.location),
    })
  })

  return (
    <DialogPrompt
      title={props.title}
      placeholder="Authorization code"
      onConfirm={(code) => {
        if (!code) return
        void client.api.integration.oauth
          .complete({
            integrationID: props.integration.id,
            attemptID: props.attempt.attemptID,
            location: locationQuery(props.location),
            code,
          })
          .then(() => {
            settled = true
            return connected(props.integration, props.location, data, dialog, toast, props.onConnected)
          })
          .catch((cause) => setError(errorMessage(cause)))
      }}
      description={() => (
        <box gap={1}>
          <text fg={theme.text.muted}>{props.attempt.instructions}</text>
          <Link href={props.attempt.url} fg={theme.markdown.link} />
          <Show when={error()}>{(value) => <text fg={theme.text.feedback.error.base}>{value()}</text>}</Show>
        </box>
      )}
    />
  )
}

function OAuthView(props: {
  title: string
  url?: string
  instructions?: string
  message: string
  onCopy?: () => void
  onOpen?: () => void
}) {
  const theme = useTheme().surface("dialog")
  return (
    <DialogLayout
      header={<DialogHeader title={props.title} />}
      footer={{
        actions: {
          primary: [
            ...(props.onCopy
              ? [
                  {
                    title: props.instructions?.match(OAUTH_CODE) ? "copy code" : "copy link",
                    key: "c",
                    onTrigger: props.onCopy,
                  },
                ]
              : []),
            ...(props.onOpen ? [{ title: "open link", key: "enter", onTrigger: props.onOpen }] : []),
          ],
        },
      }}
      legacyFooter={
        <DialogFooter
          actions={{
            secondary: [
              ...(props.onOpen ? [{ title: "open", key: "o" }] : []),
              ...(props.onCopy ? [{ title: "copy", key: "c" }] : []),
            ],
          }}
        />
      }
    >
      <box gap={1}>
        <Show when={props.url}>
          {(url) => (
            <box gap={1}>
              <Link href={url()} fg={theme.markdown.link} />
              <Show when={props.instructions}>
                {(instructions) => <text fg={theme.text.muted}>{instructions()}</text>}
              </Show>
            </box>
          )}
        </Show>
        <text fg={theme.text.muted}>{props.message}</text>
      </box>
    </DialogLayout>
  )
}

async function formAnswer(dialog: ReturnType<typeof useDialog>, title: string, fields: FormFields) {
  const answer: FormAnswer = {}
  for (const field of fields) {
    if (!active(field, answer)) continue
    const value = field.type !== "external" && field.hidden ? field.default : await fieldAnswer(dialog, title, field)
    if (value === CANCELLED) return null
    if (value !== undefined) answer[field.key] = value
  }
  return answer
}

function active(field: FormField, answer: FormAnswer) {
  if (field.type === "external" || !field.when) return true
  return field.when.every((when) => {
    const value = answer[when.key]
    if (value === undefined) return false
    const hit = Array.isArray(value) ? value.includes(String(when.value)) : value === when.value
    return when.op === "eq" ? hit : !hit
  })
}

function fieldAnswer(
  dialog: ReturnType<typeof useDialog>,
  title: string,
  field: FormField,
): Promise<FormValue | undefined | typeof CANCELLED> {
  if (field.type === "external") return externalAnswer(dialog, title, field)
  if (field.type === "multiselect") return multiselectAnswer(dialog, title, field)
  if (field.type === "boolean" || (field.type === "string" && field.options)) {
    return selectAnswer(dialog, title, field)
  }
  return textAnswer(dialog, title, field)
}

async function selectAnswer(
  dialog: ReturnType<typeof useDialog>,
  title: string,
  field: Extract<FormAnswerField, { type: "boolean" | "string" }>,
): Promise<FormValue | undefined | typeof CANCELLED> {
  if (field.type === "string" && field.custom)
    return new Promise((resolve) => {
      dialog.replace(
        () => <StringChoiceField field={field} onSubmit={resolve} />,
        () => resolve(CANCELLED),
      )
    })
  const options =
    field.type === "boolean"
      ? field.default === false
        ? [
            { title: "No", value: false as FormValue },
            { title: "Yes", value: true as FormValue },
          ]
        : [
            { title: "Yes", value: true as FormValue },
            { title: "No", value: false as FormValue },
          ]
      : (field.options ?? []).map((option) => ({
          title: option.label,
          value: option.value as FormValue,
          description: option.description,
        }))
  return new Promise<FormValue | undefined | typeof CANCELLED>((resolve) => {
    dialog.replace(
      () => (
        <DialogSelect<FormValue | undefined>
          title={formLabel(field) || title}
          options={[...options, ...(!field.required ? [{ title: "Skip", value: undefined }] : [])]}
          current={field.type === "string" ? field.default : undefined}
          onSelect={(option) => resolve(option.value)}
        />
      ),
      () => resolve(CANCELLED),
    )
  })
}

function StringChoiceField(props: {
  field: Extract<FormAnswerField, { type: "string" }>
  onSubmit: (value: string | undefined) => void
}) {
  const dialog = useDialog()
  const theme = useTheme().surface("dialog")
  const dimensions = useTerminalDimensions()
  const rows = formRows(props.field)
  const count = rows.length + (props.field.required ? 1 : 2)
  const [store, setStore] = createStore({
    selected: formSelected(props.field, props.field.default),
    editing: false,
    text: formInitialValues([props.field]).custom[props.field.key] ?? "",
    error: "",
  })
  const [textarea, setTextarea] = createSignal<TextareaRenderable>()
  let scroll: ScrollBoxRenderable | undefined
  createEffect(() => {
    const row = scroll?.getChildren()[store.selected]
    if (row) scroll?.scrollChildIntoView(row.id)
  })
  const fg = (index: number) => (store.selected === index ? theme.text.formfield.focused : theme.text.formfield.base)
  const submit = (value: string | undefined) => {
    const invalid = formValidateValue(props.field, value)
    if (invalid) return setStore("error", invalid)
    props.onSubmit(value)
  }
  const select = (index: number) => {
    setStore({ selected: index, error: "" })
    if (index === rows.length) return setStore("editing", true)
    submit(index < rows.length ? String(rows[index].value) : undefined)
  }
  const back = () => setStore({ editing: false, text: textarea()?.plainText ?? store.text, error: "" })
  Keymap.createLayer(() => ({
    mode: "modal",
    enabled: !store.editing,
    commands: [
      {
        id: "dialog.select.prev",
        title: "Previous answer",
        group: "Form",
        run: () => setStore("selected", (store.selected + count - 1) % count),
      },
      {
        id: "dialog.select.next",
        title: "Next answer",
        group: "Form",
        run: () => setStore("selected", (store.selected + 1) % count),
      },
      { id: "dialog.select.submit", title: "Select answer", group: "Form", run: () => select(store.selected) },
    ],
  }))
  Keymap.createLayer(() => ({
    mode: "modal",
    priority: 1,
    target: textarea,
    enabled: store.editing,
    commands: [
      {
        id: "dialog.prompt.submit",
        title: "Submit answer",
        group: "Form",
        run: () => submit(textarea()?.plainText.trim() || undefined),
      },
      { bind: "escape", title: "Back to answers", group: "Form", run: back },
    ],
  }))
  return (
    <DialogLayout
      header={<DialogHeader title={formLabel(props.field)} onClose={() => (store.editing ? back() : dialog.clear())} />}
      footer={{
        actions: {
          secondary: store.editing
            ? [
                { title: "submit", key: "enter", onTrigger: () => submit(textarea()?.plainText.trim() || undefined) },
                { title: "back", key: "esc", onTrigger: back },
              ]
            : [
                { title: "select", key: "↑/↓" },
                { title: "confirm", key: "enter", onTrigger: () => select(store.selected) },
                { title: "cancel", key: "esc", onTrigger: () => dialog.clear() },
              ],
        },
      }}
    >
      <box gap={1}>
        <Show when={props.field.description}>
          {(description) => <text fg={theme.text.muted}>{description()}</text>}
        </Show>
        <scrollbox
          gap={1}
          height={Math.min(
            count + rows.filter((row) => row.description).length,
            Math.max(3, Math.floor(dimensions().height / 2) - 6),
          )}
          scrollbarOptions={{ visible: false }}
          ref={(value: ScrollBoxRenderable) => {
            scroll = value
          }}
        >
          <For each={rows}>
            {(row, index) => (
              <box onMouseUp={() => select(index())}>
                <text fg={fg(index())}>
                  {index() + 1}. {row.label}
                </text>
                <Show when={row.description}>
                  {(description) => (
                    <box paddingLeft={3}>
                      <text fg={theme.text.muted}>{description()}</text>
                    </box>
                  )}
                </Show>
              </box>
            )}
          </For>
          <box flexDirection="row" gap={1} onMouseUp={() => select(rows.length)}>
            <text fg={fg(rows.length)}>{rows.length + 1}.</text>
            <Show
              when={store.editing}
              fallback={<text fg={fg(rows.length)}>{store.text || "Type your own answer"}</text>}
            >
              <textarea
                height={1}
                flexGrow={1}
                wrapMode="none"
                initialValue={store.text}
                placeholder={props.field.placeholder ?? "Type your own answer"}
                placeholderColor={theme.text.muted}
                textColor={theme.text.formfield.focused}
                focusedTextColor={theme.text.formfield.focused}
                cursorColor={theme.text.formfield.focused}
                ref={(value: TextareaRenderable) => {
                  setTextarea(value)
                  value.traits = { status: "ANSWER" }
                  queueMicrotask(() => {
                    if (value.isDestroyed) return
                    value.focus()
                    value.gotoLineEnd()
                  })
                }}
                onContentChange={() => {
                  const text = textarea()?.plainText ?? ""
                  setStore("text", text)
                  if (store.error && !formValidateValue(props.field, text.trim() || undefined)) setStore("error", "")
                }}
              />
            </Show>
          </box>
          <Show when={!props.field.required}>
            <text fg={fg(rows.length + 1)} onMouseUp={() => select(rows.length + 1)}>
              {rows.length + 2}. Skip
            </text>
          </Show>
        </scrollbox>
        <Show when={store.error}>{(error) => <text fg={theme.text.feedback.error.base}>{error()}</text>}</Show>
      </box>
    </DialogLayout>
  )
}

function textAnswer(
  dialog: ReturnType<typeof useDialog>,
  title: string,
  field: Extract<FormAnswerField, { type: "string" | "number" | "integer" }>,
  initial = field.default === undefined ? undefined : String(field.default),
): Promise<FormValue | undefined | typeof CANCELLED> {
  return new Promise<FormValue | undefined | typeof CANCELLED>((resolve) => {
    dialog.replace(
      () => {
        const theme = useTheme().surface("dialog")
        const [error, setError] = createSignal<string>()
        return (
          <DialogPrompt
            title={formLabel(field) || title}
            placeholder={field.type === "string" ? field.placeholder : undefined}
            value={initial}
            onConfirm={(input) => {
              const text = input.trim()
              const value = text === "" && !field.required ? undefined : field.type === "string" ? text : Number(text)
              const invalid = formValidateValue(field, value)
              if (invalid) {
                setError(invalid)
                return
              }
              resolve(value)
            }}
            description={() => (
              // An empty box would still take a row in the prompt's gap, so render nothing without content.
              <Show when={field.description || error()}>
                <box gap={1}>
                  <Show when={field.description}>
                    {(description) => <text fg={theme.text.muted}>{description()}</text>}
                  </Show>
                  <Show when={error()}>{(value) => <text fg={theme.text.feedback.error.base}>{value()}</text>}</Show>
                </box>
              </Show>
            )}
          />
        )
      },
      () => resolve(CANCELLED),
    )
  })
}

async function multiselectAnswer(
  dialog: ReturnType<typeof useDialog>,
  title: string,
  field: Extract<FormAnswerField, { type: "multiselect" }>,
): Promise<FormValue | typeof CANCELLED> {
  const selected = field.default ? [...field.default] : []
  while (true) {
    const invalid = formValidateValue(field, selected)
    const choice = await new Promise<string | typeof CUSTOM | typeof SUBMIT | typeof CANCELLED>((resolve) => {
      dialog.replace(
        () => (
          <DialogSelect<string | typeof CUSTOM | typeof SUBMIT>
            title={formLabel(field) || title}
            options={[
              ...field.options.map((option) => ({
                title: `[${selected.includes(option.value) ? "x" : " "}] ${option.label}`,
                value: option.value,
                description: option.description,
                disabled:
                  !selected.includes(option.value) && field.maxItems !== undefined && selected.length >= field.maxItems,
              })),
              ...(field.custom ? [{ title: "Type your own answer", value: CUSTOM as typeof CUSTOM }] : []),
              {
                title: "Continue",
                value: SUBMIT as typeof SUBMIT,
                description: invalid,
                disabled: invalid !== undefined,
              },
            ]}
            onSelect={(option) => resolve(option.value)}
          />
        ),
        () => resolve(CANCELLED),
      )
    })
    if (choice === CANCELLED) return CANCELLED
    if (choice === SUBMIT) return selected
    if (choice === CUSTOM) {
      const value = await customAnswer(dialog, title, field)
      if (value === CANCELLED) return CANCELLED
      if (value && !selected.includes(value)) selected.push(value)
      continue
    }
    selected.splice(0, selected.length, ...formToggleMultiselect(selected, choice))
  }
}

function customAnswer(
  dialog: ReturnType<typeof useDialog>,
  title: string,
  field: Extract<FormAnswerField, { type: "multiselect" }>,
): Promise<string | typeof CANCELLED> {
  return new Promise<string | typeof CANCELLED>((resolve) => {
    dialog.replace(
      () => (
        <DialogPrompt
          title={formLabel(field) || title}
          placeholder="Type your own answer"
          onConfirm={(value) => {
            if (value) resolve(value)
          }}
        />
      ),
      () => resolve(CANCELLED),
    )
  })
}

async function externalAnswer(
  dialog: ReturnType<typeof useDialog>,
  title: string,
  field: Extract<FormField, { type: "external" }>,
): Promise<true | typeof CANCELLED> {
  let opened = false
  while (true) {
    const choice = await new Promise<true | typeof OPEN | typeof CANCELLED>((resolve) => {
      dialog.replace(
        () => (
          <DialogSelect<true | typeof OPEN>
            title={formLabel(field) || title}
            options={[
              { title: opened ? "Open link again" : "Open link", value: OPEN as typeof OPEN, description: field.url },
              { title: "I finished", value: true as const, description: field.description, disabled: !opened },
            ]}
            onSelect={(option) => resolve(option.value)}
          />
        ),
        () => resolve(CANCELLED),
      )
    })
    if (choice === CANCELLED) return CANCELLED
    if (choice === true) return true
    const result = await new Promise<boolean | typeof CANCELLED>((resolve) => {
      dialog.replace(
        () => <OAuthView title={formLabel(field) || title} message="Opening link…" />,
        () => resolve(CANCELLED),
      )
      void openUrl(field.url).then(
        () => resolve(true),
        () => resolve(false),
      )
    })
    if (result === CANCELLED) return CANCELLED
    opened ||= result
  }
}

async function connected(
  integration: IntegrationInfo,
  location: LocationRef,
  data: ReturnType<typeof useData>,
  dialog: ReturnType<typeof useDialog>,
  toast: ReturnType<typeof useToast>,
  onConnected?: OnIntegrationConnected,
) {
  data.location.integration.invalidate(location)
  data.location.model.invalidate(location)
  data.location.provider.invalidate(location)
  await Promise.all([
    data.location.integration.sync(location),
    data.location.model.sync(location),
    data.location.provider.sync(location),
  ])
  toast.show({ variant: "success", message: `Connected ${integration.name}` })
  if (onConnected) {
    // One integration can serve several providers, such as OpenCode's workspace models and OpenCode Go, so the
    // model picker that follows lists all of them rather than the first.
    onConnected(
      (data.location.provider.list(location) ?? []).some(
        (provider) => provider.integrationID === integration.id || provider.id === integration.id,
      )
        ? integration.id
        : undefined,
    )
    return
  }
  dialog.clear()
}

function locationQuery(location: LocationRef) {
  return { directory: location.directory }
}

/** A provider id from its display name: lowercase words joined with dashes, unique against `taken`. */
function providerIDFromName(name: string, taken: ReadonlySet<string>) {
  const base = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "custom"
  if (!taken.has(base)) return base

  let index = 2
  while (taken.has(`${base}-${index}`)) index += 1

  return `${base}-${index}`
}

async function addCustomProvider(
  location: LocationRef,
  data: ReturnType<typeof useData>,
  dialog: ReturnType<typeof useDialog>,
  client: ReturnType<typeof useClient>,
  toast: ReturnType<typeof useToast>,
) {
  const nameInput = await textPrompt(dialog, "Add custom provider", "Name")
  if (nameInput === CANCELLED) return
  const name = nameInput.trim()
  if (!name) {
    toast.show({ variant: "error", message: "A provider needs a name" })
    return
  }
  const baseURLInput = await textPrompt(dialog, `Base URL for ${name}`, "https://api.example.com/v1")
  if (baseURLInput === CANCELLED) return
  const baseURL = baseURLInput.trim()
  if (!baseURL) {
    toast.show({ variant: "error", message: "A custom provider needs a base URL" })
    return
  }
  const mode = await modePrompt(dialog, `API mode for ${name}`, "chat")
  if (mode === CANCELLED) return
  const key = await textPrompt(dialog, `API key for ${name}`, "Optional")
  if (key === CANCELLED) return

  const taken = new Set((data.location.provider.list(location) ?? []).map((provider) => provider.id))
  const id = providerIDFromName(name, taken)

  try {
    await client.api.experimental.config.update({
      providers: {
        [id]: { name, package: providerModePackage(mode), settings: { baseURL } },
      },
    })
    if (key.trim())
      await client.api.integration.connect.key({ integrationID: id, location: locationQuery(location), key: key.trim() })
    data.location.integration.invalidate(location)
    data.location.provider.invalidate(location)
    await Promise.all([data.location.integration.sync(location), data.location.provider.sync(location)])
    toast.show({ variant: "success", message: `Added ${name}` })
  } catch (cause) {
    toast.error(cause)
  }
}

function providerFor(data: ReturnType<typeof useData>, integration: IntegrationInfo, location: LocationRef) {
  return (data.location.provider.list(location) ?? []).find(
    (provider) => provider.integrationID === integration.id || provider.id === integration.id,
  )
}

type ProviderApiMode = "chat" | "completions" | "anthropic"

const providerModeLabels: Record<ProviderApiMode, string> = {
  chat: "OpenAI Responses",
  completions: "OpenAI Chat Completions",
  anthropic: "Anthropic Messages",
}

function providerApiMode(pkg: string | undefined): ProviderApiMode {
  if (pkg?.includes("anthropic")) return "anthropic"
  if (pkg === "@opencode/ai/providers/openai-compatible-responses") return "chat"
  return "completions"
}

function providerModePackage(mode: ProviderApiMode) {
  if (mode === "anthropic") return "@opencode/ai/providers/anthropic-compatible"
  if (mode === "chat") return "@opencode/ai/providers/openai-compatible-responses"
  return "@opencode/ai/providers/openai-compatible"
}

function textPrompt(
  dialog: ReturnType<typeof useDialog>,
  title: string,
  placeholder: string,
  initial?: string,
): Promise<string | typeof CANCELLED> {
  return new Promise((resolve) => {
    dialog.replace(
      () => <DialogPrompt title={title} placeholder={placeholder} value={initial} onConfirm={resolve} />,
      () => resolve(CANCELLED),
    )
  })
}

function modePrompt(
  dialog: ReturnType<typeof useDialog>,
  title: string,
  current: ProviderApiMode,
): Promise<ProviderApiMode | typeof CANCELLED> {
  const modes: ProviderApiMode[] = ["chat", "completions", "anthropic"]
  return new Promise((resolve) => {
    dialog.replace(
      () => (
        <DialogSelect<ProviderApiMode>
          title={title}
          options={modes.map((mode) => ({ title: providerModeLabels[mode], value: mode }))}
          current={current}
          onSelect={(option) => resolve(option.value)}
        />
      ),
      () => resolve(CANCELLED),
    )
  })
}

async function editProvider(
  integration: IntegrationInfo,
  location: LocationRef,
  data: ReturnType<typeof useData>,
  dialog: ReturnType<typeof useDialog>,
  client: ReturnType<typeof useClient>,
  toast: ReturnType<typeof useToast>,
) {
  const provider = providerFor(data, integration, location)
  const providerID = provider?.id ?? integration.id
  // The mode the provider's current package speaks, so a save can tell a chosen mode from one the
  // prompt only opened with.
  const openingMode = providerApiMode(provider?.package)
  const baseURL = await textPrompt(
    dialog,
    `Edit ${integration.name}`,
    "Base URL",
    typeof provider?.settings?.baseURL === "string" ? provider.settings.baseURL : undefined,
  )
  if (baseURL === CANCELLED) return
  const mode = await modePrompt(dialog, `API mode for ${integration.name}`, openingMode)
  if (mode === CANCELLED) return
  const key = await textPrompt(dialog, `API key for ${integration.name}`, "Leave empty to keep the current key")
  if (key === CANCELLED) return
  try {
    // Only a changed mode means a new package: providerApiMode reads any package it does not recognise as
    // completions, so writing it every time would turn a native provider into its *-compatible shim just
    // for editing the base URL, changing which SDK the provider and its models load.
    const pkg = mode === openingMode ? undefined : providerModePackage(mode)
    await client.api.experimental.config.update({
      providers: {
        [providerID]: { package: pkg, settings: { baseURL: baseURL.trim() || null } },
      },
    })
    if (key.trim())
      await client.api.integration.connect.key({
        integrationID: integration.id,
        location: locationQuery(location),
        key: key.trim(),
      })
    data.location.provider.invalidate(location)
    await data.location.provider.sync(location)
    toast.show({ variant: "success", message: `Updated ${integration.name}` })
  } catch (cause) {
    toast.error(cause)
  }
}

function remoteModelMeta(model: { context?: number; vision?: boolean; reasoning?: boolean }) {
  const context = model.context
    ? model.context >= 1_000_000
      ? `${Math.round(model.context / 100_000) / 10}M`
      : `${Math.round(model.context / 1000)}k`
    : ""

  return [context, model.vision ? "vision" : "", model.reasoning ? "reasoning" : ""].filter(Boolean).join(" · ")
}

async function addProviderModels(
  integration: IntegrationInfo,
  location: LocationRef,
  data: ReturnType<typeof useData>,
  dialog: ReturnType<typeof useDialog>,
  client: ReturnType<typeof useClient>,
  toast: ReturnType<typeof useToast>,
) {
  const providerID = providerFor(data, integration, location)?.id ?? integration.id
  const known = new Set(
    (data.location.model.list(location) ?? [])
      .filter((model) => model.providerID === providerID)
      .map((model) => model.id),
  )
  const remote = await client.api.experimental.provider
    .models({ providerID, location: locationQuery(location) })
    .catch((cause) => {
      toast.error(cause)
      return undefined
    })
  if (!remote) return
  const candidates = remote.models
    .filter((model) => !known.has(model.id))
    .toSorted((a, b) => a.id.localeCompare(b.id))
  if (candidates.length === 0) {
    toast.show({ variant: "info", message: `${integration.name} listed no new models` })
    return
  }

  const selected = new Set<string>()
  while (true) {
    const choice = await new Promise<string | typeof SUBMIT | typeof CANCELLED>((resolve) => {
      dialog.replace(
        () => (
          <DialogSelect<string | typeof SUBMIT>
            title={`Add models to ${integration.name}`}
            options={[
              ...candidates.map((model) => ({
                title: `[${selected.has(model.id) ? "x" : " "}] ${model.name ?? model.id}`,
                value: model.id,
                description: remoteModelMeta(model),
              })),
              {
                title: "Add selected",
                value: SUBMIT as typeof SUBMIT,
                disabled: selected.size === 0,
              },
            ]}
            onSelect={(option) => resolve(option.value)}
          />
        ),
        () => resolve(CANCELLED),
      )
    })
    if (choice === CANCELLED) return
    if (choice === SUBMIT) break
    if (selected.has(choice)) selected.delete(choice)
    else selected.add(choice)
  }

  try {
    await client.api.experimental.config.update({
      providers: {
        [providerID]: {
          models: Object.fromEntries(
            candidates
              .filter((model) => selected.has(model.id))
              .map((model) => [
                model.id,
                {
                  name: model.name ?? model.id,
                  ...(model.context ? { limit: { context: model.context } } : {}),
                  capabilities: {
                    input: model.vision ? ["text", "image"] : ["text"],
                    output: ["text"],
                    ...(model.reasoning ? { reasoning: { supported: true } } : {}),
                  },
                },
              ]),
          ),
        },
      },
    })
    data.location.model.invalidate(location)
    data.location.provider.invalidate(location)
    await Promise.all([data.location.model.sync(location), data.location.provider.sync(location)])
    toast.show({ variant: "success", message: `Added ${selected.size} models to ${integration.name}` })
  } catch (cause) {
    toast.error(cause)
  }
}
