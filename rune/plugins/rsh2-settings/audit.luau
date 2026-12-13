--!strict
local ui = require("@opencode/ui")
local auditIcon = "rsh2-settings:audit"

local function mount(ctx: WindowContext)
    local Server = ctx:GetService("Server")
    local Servers = ctx:GetService("Servers")
    local Layout = ctx:GetService("Layout")
    local Timeline = ctx:GetService("Timeline")
    local changed = ctx:CreateSignal()
    local session: string? = nil
    local boundServer: string? = nil
    local state: any = nil
    local errorText: string? = nil
    local revision = 0

    local function active(): string
        return Servers:Current() or "local"
    end

    local function load(server: string, id: string, run: boolean)
        revision += 1
        local token = revision
        boundServer, session, errorText = server, id, nil
        state = if run then { state = "running", enabled = true } else nil
        changed:Fire()
        local encodedID = Server:EncodeUri(id)
        local endpoint = "/api/experimental/session/" .. encodedID .. "/audit"
        local method: HttpMethod = if run then "POST" else "GET"
        -- Use the status-preserving request path for both the Audit and session endpoints.
        local requestOptions = { server = server, timeout = 15 }
        repeat
            local response = Server:RequestAsync(method, endpoint, nil, requestOptions)
            if revision ~= token then return end
            if not response.ok or type(response.json) ~= "table" then
                local message = if type(response.json) == "table" then response.json.message else nil
                if response.status == 404 then
                    local sessionResponse = Server:RequestAsync("GET", "/api/session/" .. encodedID, nil, requestOptions)
                    if revision ~= token then return end
                    if sessionResponse.ok then
                        message = "The connected gateway does not support Audit. Update it and reopen the app, then try again."
                    elseif sessionResponse.status == 404 then
                        message = "This session is unavailable on the connected gateway. Reopen it from the session list and try again."
                    end
                end
                state = nil
                errorText = if type(message) == "string" then message else "Could not load Audit. Check your connection and try again."
                changed:Fire()
                return
            end
            state = response.json
            changed:Fire()
            if state.state ~= "running" then return end
            task.wait(1.5)
            method = "GET"
        until revision ~= token
    end

    local panel = ctx:AddPanel({
        id = "audit",
        title = "Audit",
        icon = auditIcon,
        description = "Review the current session against the user’s instructions",
        render = function(view, props)
            local server, id = active(), props.sessionId
            if session ~= id or boundServer ~= server then
                session, boundServer, state, errorText = id, server, nil, nil
                task.spawn(function() load(server, id, false) end)
            end
            local current = state
            local report = if current then current.report else nil
            local phase = if errorText then "unreachable"
                elseif not current then "checking"
                elseif current.state == "running" then "running"
                elseif not current.enabled then "blocked"
                elseif current.error then "failed"
                elseif not Server:CanWrite() then "read-only"
                elseif report then "report"
                else "ready"

            local statuses = {
                unreachable = "Could not check Audit",
                checking = "Checking availability…",
                running = "Reviewing session…",
                blocked = "Audit unavailable",
                failed = "Audit needs attention",
                ["read-only"] = "Read-only connection",
                report = "Latest audit",
                ready = "Review this session",
            }
            local description = if phase == "ready" then "The audit model reviews saved messages, tool results and Trajectory against your instructions. The session stays unchanged."
                elseif phase == "running" then "Checking the saved conversation and tool activity. You can close this panel while the audit runs."
                elseif phase == "read-only" then "Connect with write access to start an audit."
                else errorText or (if phase == "blocked" then current.reason else nil) or (if current then current.error else nil)
            local actions: { UiNode } = {}
            if phase == "blocked" then
                table.insert(actions, ui.button({ key = "rsh-audit-context-settings", text = "Open Trajectory settings", variant = "primary",
                    onPress = view:Handler(function() Layout:OpenSettings("rsh2-config-context") end) }))
            end
            if phase == "blocked" or phase == "unreachable" then
                table.insert(actions, ui.button({ key = "rsh-audit-refresh", text = if phase == "blocked" then "Check again" else "Retry",
                    onPress = view:Handler(function() load(server, id, false) end) }))
            elseif phase == "ready" or phase == "report" or (phase == "failed" and Server:CanWrite()) then
                table.insert(actions, ui.button({ key = "rsh-audit-run", variant = "primary",
                    text = if phase == "failed" then "Retry audit" elseif report then "Run new audit" else "Run audit",
                    onPress = view:Handler(function() load(server, id, true) end) }))
                table.insert(actions, ui.button({ key = "rsh-audit-model-settings", text = "Model settings", variant = "ghost",
                    onPress = view:Handler(function() Layout:OpenSettings("rsh2-audit") end) }))
            end
            local body: { UiNode } = {
                ui.col({ w = "full", gap = 8 }, {
                    ui.text(statuses[phase], { wrap = true, weight = "semibold" }),
                    if description then ui.text(description, { wrap = true, color = "text-weak" }) else nil,
                    if #actions > 0 then ui.row({ gap = 8, wrap = true }, actions) else nil,
                }),
            }
            if report then
                local function section(title: string, findings: { any }, kind: string): UiNode
                    local rows: { UiNode } = {}
                    for index, finding in findings do
                        local card: { UiNode } = {
                            ui.text("Requirement", { color = "text-weak" }),
                            ui.text(finding.requirement, { wrap = true, weight = "semibold" }),
                            ui.text(if kind == "confirmed" then "What happened" else "Claim to verify", { color = "text-weak" }),
                            ui.text(finding.fact, { wrap = true }),
                        }
                        for evidenceIndex, evidence in finding.evidence do
                            local source = if evidence.messageID then ui.button({
                                key = `rsh-audit-evidence-{kind}-{index}-{evidenceIndex}`,
                                text = if evidence.callID then "Open tool call" else "Open message",
                                variant = "outline",
                                help = evidence.label,
                                onPress = view:Handler(function()
                                    Timeline:ScrollToMessage(id, evidence.messageID, { highlight = true, toolCallId = evidence.callID })
                                end),
                            }) else nil
                            table.insert(card, ui.col({ w = "full", gap = 4, pt = 6 }, {
                                ui.text(evidence.label, { wrap = true, weight = "semibold" }),
                                ui.text(evidence.quote, { wrap = true, selectable = true }),
                                if source then ui.row({}, { source }) else nil,
                            }))
                        end
                        table.insert(rows, ui.col({ w = "full", pad = 10, gap = 6 }, card))
                    end
                    return ui.settingsList({ title = `{title} ({#findings})` }, rows)
                end
                if #report.confirmed > 0 then
                    table.insert(body, section("Confirmed discrepancies", report.confirmed, "confirmed"))
                elseif report.chunks > 0 then
                    table.insert(body, ui.text("No discrepancies confirmed in the material reviewed.", { wrap = true }))
                end
                if #report.unverified > 0 then
                    table.insert(body, section("Unverified claims", report.unverified, "unverified"))
                end
                if #report.limitations > 0 then
                    local notes: { UiNode } = {}
                    for _, text in report.limitations do
                        table.insert(notes, ui.text(text, { wrap = true }))
                    end
                    table.insert(body, ui.settingsList({ title = "What could not be established" }, notes))
                end
                table.insert(body, ui.text(`{report.providerID}/{report.modelID} · {report.messages} messages · {report.trajectoryCalls} model calls · {report.chunks}/{report.totalChunks} batches reviewed`,
                    { wrap = true, color = "text-weak" }))
            end
            return ui.col({ w = "full", h = "full", pad = 12, scrollY = true, gap = 16 }, body)
        end,
    })
    changed:Connect(function() panel:Refresh() end)
    ctx:AddSlot({
        id = "audit-button", at = "session.composer.toolbar",
        render = function(view, props)
            if not props.sessionId or props.active == false then return nil end
            return ui.iconButton({
                key = "rsh-audit-open", label = "Audit", icon = auditIcon,
                w = 32, h = 30, variant = "ghost-muted",
                help = "Audit this session", helpSide = "top",
                onPress = view:Handler(function() Layout:OpenPanel("audit") end),
            })
        end,
    })
    ctx:AddCommand({ id = "rsh.audit", title = "Open Session Audit", requiresSession = true,
        run = function() Layout:OpenPanel("audit") end })

    require("./audit-settings").mount(ctx, auditIcon)
end

return { mount = mount }
