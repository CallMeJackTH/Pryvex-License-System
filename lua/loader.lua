-- Pryvex Hub Premium Loader
-- License verification happens before the UI library is downloaded.
-- DeviceId is executor-local and client-reported, not hardware attestation.

local env = (getgenv and getgenv()) or _G

local function stop(message, shouldKick)
    message = tostring(message)
    warn("[Pryvex] " .. message)
    if shouldKick then
        pcall(function()
            game:GetService("StarterGui"):SetCore("SendNotification", {
                Title = "Pryvex License",
                Text = message,
                Duration = 5
            })
        end)
        task.wait(1)
        pcall(function()
            game:GetService("Players").LocalPlayer:Kick("[Pryvex] " .. message)
        end)
    end
    return nil
end

if type(env.Key) ~= "string" or env.Key == "" then
    return stop("Missing Premium key. Set getgenv().Key first.")
end

local deviceFile = "Pryvex_DeviceId.txt"
if type(env.DeviceId) ~= "string" or #env.DeviceId < 8 then
    if type(isfile) ~= "function" or type(readfile) ~= "function"
        or type(writefile) ~= "function" then
        return stop("This executor must support isfile, readfile, and writefile to remember this device.")
    end

    local fileOk, deviceId = pcall(function()
        if isfile(deviceFile) then
            return readfile(deviceFile)
        end
        local newId = game:GetService("HttpService"):GenerateGUID(false)
        writefile(deviceFile, newId)
        return newId
    end)

    if not fileOk or type(deviceId) ~= "string" or #deviceId < 8 then
        return stop("Could not create or read the saved device ID.")
    end
    env.DeviceId = deviceId
end

local helperURL = "https://raw.githubusercontent.com/CallMeJackTH/Pryvex-License-System/main/lua/PryvexLicense.lua"

local ok, helperSource = pcall(function()
    return game:HttpGet(helperURL)
end)
if not ok or type(helperSource) ~= "string" or helperSource == "" then
    return stop("Could not download the license module.")
end

local compileOk, createLicense = pcall(loadstring, helperSource)
if not compileOk or type(createLicense) ~= "function" then
    return stop("Could not compile the license module.")
end

local initOk, License = pcall(createLicense)
if not initOk or type(License) ~= "table" or type(License.verify) ~= "function" then
    return stop("License module did not initialize correctly.")
end

local verifyOk, isPremium, verifyCode, verifyMessage = pcall(License.verify)
if not verifyOk then
    return stop("License verification could not run: " .. tostring(isPremium))
end
if isPremium ~= true then
    local messages = {
        KEY_INVALID = "License key is invalid or not found.",
        KEY_DELETED = "This license key has been deleted.",
        KEY_DISABLED = "This license key has been disabled.",
        KEY_BANNED = "This license key has been banned.",
        KEY_EXPIRED = "This license key has expired.",
        DEVICE_MISMATCH = "This key is already bound to another device.",
        DEVICE_INVALID = "Device identifier is invalid."
    }
    local reason = messages[verifyCode] or verifyMessage or "License server is temporarily unavailable."
    local rejectCodes = {
        KEY_INVALID = true,
        KEY_DELETED = true,
        KEY_DISABLED = true,
        KEY_BANNED = true,
        KEY_EXPIRED = true,
        DEVICE_MISMATCH = true,
        DEVICE_INVALID = true
    }
    return stop(reason, rejectCodes[verifyCode] == true)
end

print("[Pryvex] Premium license verified.")

-- Pryvex Map Pre-Loader (runs only after the Premium key has been verified).
-- Fill each URL below when the corresponding map script is ready.
do
    local mapScripts = {
        ["136801880565837"] = { Name = "[FPS] Flick", URL = "https://raw.githubusercontent.com/CallMeJackTH/Pryvex-License-System/refs/heads/main/lua/Map/Flick.lua" },
        ["10449761463"] = { Name = "The Strongest Battlegrounds", URL = "https://raw.githubusercontent.com/CallMeJackTH/Pryvex-License-System/refs/heads/main/lua/Map/TSB.lua" },
        ["93978595733734"] = { Name = "[Treatment] Severity Zone", URL = "" },
        ["107778070777162"] = { Name = "Steal An Egg", URL = "" },
        ["100068273119174"] = { Name = "Clean All the Leaves", URL = "" }
    }

    local placeId = tostring(game.PlaceId)
    local map = mapScripts[placeId]

    if map then
        local ICON = "rbxassetid://127972121421541"

        -- Every string shown by the loading UI lives here so it is easy to edit.
        local TEXT = {
            Brand = "PRYVEX",
            Sub = "PREMIUM  /  MAP LOADER",
            Secure = "SECURE",
            GameLabel = "GAME DETECTED",
            PlaceLabel = "PLACE ID",
            DownloadLabel = "SCRIPT DOWNLOAD",
            Detecting = "Detecting game from Place ID...",
            Connecting = "Connecting to script server...",
            Downloading = "Downloading script...",
            Verifying = "Verifying script integrity...",
            Loaded = "Script loaded successfully",
            DownloadFailed = "Failed to download script",
            CompileFailed = "Script error - could not compile",
            NoLink = "Script link not set for this game"
        }

        local Players = game:GetService("Players")
        local TweenService = game:GetService("TweenService")
        local RunService = game:GetService("RunService")

        ----------------------------------------------------------------------
        -- UI (visual only). If anything in here errors, the script still loads.
        ----------------------------------------------------------------------
        local function buildUi()
            local WHITE = Color3.fromRGB(255, 255, 255)
            local TXT_DIM = Color3.fromRGB(112, 112, 112)
            local TXT_OFF = Color3.fromRGB(72, 72, 72)
            local BG_PANEL = Color3.fromRGB(12, 12, 12)
            local BG_CARD = Color3.fromRGB(21, 21, 21)
            local LINE = Color3.fromRGB(52, 52, 52)
            local TRACK = Color3.fromRGB(48, 48, 48)
            local STEP_OFF = Color3.fromRGB(62, 62, 62)
            local AMBER = Color3.fromRGB(255, 190, 115)
            local RED = Color3.fromRGB(255, 112, 130)

            local FALLBACK_FONT = {
                Bold = Enum.Font.GothamBold,
                SemiBold = Enum.Font.GothamSemibold,
                Medium = Enum.Font.GothamMedium,
                Regular = Enum.Font.Gotham
            }

            local function new(className, props, parentObject)
                local item = Instance.new(className)
                for key, value in pairs(props) do
                    item[key] = value
                end
                item.Parent = parentObject
                return item
            end

            local function corner(object, radius)
                return new("UICorner", {
                    CornerRadius = radius == true and UDim.new(1, 0) or UDim.new(0, radius)
                }, object)
            end

            local function applyFont(item, weight, italic)
                local ok = pcall(function()
                    item.FontFace = Font.new(
                        "rbxasset://fonts/families/Montserrat.json",
                        Enum.FontWeight[weight],
                        italic and Enum.FontStyle.Italic or Enum.FontStyle.Normal
                    )
                end)
                if not ok then
                    item.Font = FALLBACK_FONT[weight] or Enum.Font.Gotham
                end
            end

            local function text(parentObject, name, str, position, size, textSize, color, weight, italic, align)
                local item = new("TextLabel", {
                    Name = name,
                    BackgroundTransparency = 1,
                    Position = position,
                    Size = size,
                    Text = str,
                    TextSize = textSize,
                    TextColor3 = color,
                    TextXAlignment = align or Enum.TextXAlignment.Left,
                    TextYAlignment = Enum.TextYAlignment.Center,
                    TextWrapped = false
                }, parentObject)
                applyFont(item, weight, italic)
                return item
            end

            local function buildCheck(parentObject, size, color)
                local k = size / 16
                local function arm(cx, cy, w, h, rotation)
                    local item = new("Frame", {
                        AnchorPoint = Vector2.new(0.5, 0.5),
                        Position = UDim2.fromOffset(cx * k, cy * k),
                        Size = UDim2.fromOffset(w * k, h * k),
                        Rotation = rotation,
                        BackgroundColor3 = color,
                        BorderSizePixel = 0
                    }, parentObject)
                    corner(item, 1)
                end
                arm(5.2, 10.0, 2, 5, -45)
                arm(9.6, 8.2, 2, 9, 45)
            end

            local function tween(object, duration, props, style, direction)
                local item = TweenService:Create(object, TweenInfo.new(
                    duration,
                    style or Enum.EasingStyle.Quint,
                    direction or Enum.EasingDirection.Out
                ), props)
                item:Play()
                return item
            end

            local function prefix(str, count)
                local length = utf8.len(str)
                if not length then return str:sub(1, count) end
                if count >= length then return str end
                return str:sub(1, utf8.offset(str, count + 1) - 1)
            end

            local function withCommas(number)
                local s = tostring(number):reverse():gsub("(%d%d%d)", "%1,")
                s = s:reverse():gsub("^,", "")
                return s
            end

            local player = Players.LocalPlayer
            local parent
            pcall(function() parent = game:GetService("CoreGui") end)
            if not parent then
                parent = player:WaitForChild("PlayerGui")
            end

            local oldGui = parent:FindFirstChild("PryvexMapPreLoader")
            if oldGui then oldGui:Destroy() end

            local gui = new("ScreenGui", {
                Name = "PryvexMapPreLoader",
                ResetOnSpawn = false,
                IgnoreGuiInset = true,
                DisplayOrder = 999998,
                ZIndexBehavior = Enum.ZIndexBehavior.Sibling
            }, nil)

            ------------------------------------------------------------------
            -- Backdrop: near-black screen, soft vignette, large faded logo
            ------------------------------------------------------------------
            local backdrop = new("CanvasGroup", {
                Name = "Backdrop",
                Size = UDim2.fromScale(1, 1),
                BackgroundColor3 = Color3.fromRGB(11, 11, 11),
                BorderSizePixel = 0,
                GroupTransparency = 1,
                ZIndex = 1
            }, gui)

            local bigLogo = new("ImageLabel", {
                Name = "BigLogo",
                BackgroundTransparency = 1,
                AnchorPoint = Vector2.new(0.5, 0.5),
                Position = UDim2.fromScale(0.667, 0.48),
                Size = UDim2.fromScale(0, 0.74),
                Image = ICON,
                ImageColor3 = WHITE,
                ImageTransparency = 0.87,
                ScaleType = Enum.ScaleType.Fit,
                ZIndex = 2
            }, backdrop)
            new("UIAspectRatioConstraint", {
                AspectRatio = 1.39,
                DominantAxis = Enum.DominantAxis.Height
            }, bigLogo)

            local function vignette(rotation, edge)
                local item = new("Frame", {
                    Name = "Vignette",
                    Size = UDim2.fromScale(1, 1),
                    BackgroundColor3 = Color3.new(0, 0, 0),
                    BorderSizePixel = 0,
                    ZIndex = 3
                }, backdrop)
                new("UIGradient", {
                    Rotation = rotation,
                    Transparency = NumberSequence.new({
                        NumberSequenceKeypoint.new(0, edge),
                        NumberSequenceKeypoint.new(0.5, 1),
                        NumberSequenceKeypoint.new(1, edge)
                    })
                }, item)
            end
            vignette(0, 0.45)
            vignette(90, 0.5)

            ------------------------------------------------------------------
            -- Window
            ------------------------------------------------------------------
            local panel = new("Frame", {
                Name = "Window",
                AnchorPoint = Vector2.new(0.5, 0.5),
                Position = UDim2.fromScale(0.5, 0.5),
                Size = UDim2.fromOffset(560, 346),
                BackgroundColor3 = BG_PANEL,
                BackgroundTransparency = 1,
                BorderSizePixel = 0,
                ZIndex = 10
            }, gui)
            corner(panel, 18)
            local panelStroke = new("UIStroke", {
                Color = Color3.fromRGB(80, 80, 80),
                Thickness = 1,
                Transparency = 1,
                ApplyStrokeMode = Enum.ApplyStrokeMode.Border
            }, panel)
            local viewScale = new("UIScale", { Scale = 1 }, panel)
            pcall(function()
                local camera = workspace.CurrentCamera
                if camera then
                    local view = camera.ViewportSize
                    viewScale.Scale = math.clamp(math.min(view.X / 640, view.Y / 400), 0.5, 1.35)
                end
            end)

            local function group(name)
                return new("CanvasGroup", {
                    Name = name,
                    BackgroundTransparency = 1,
                    BorderSizePixel = 0,
                    Size = UDim2.fromScale(1, 1),
                    GroupTransparency = 1,
                    ZIndex = 11
                }, panel)
            end

            ------------------------------------------------------------------
            -- Header: icon, PRYVEX, subtitle, SECURE pill, separator
            ------------------------------------------------------------------
            local header = group("Header")

            new("ImageLabel", {
                Name = "PryvexIcon",
                BackgroundTransparency = 1,
                Position = UDim2.fromOffset(33, 24),
                Size = UDim2.fromOffset(62, 44),
                Image = ICON,
                ImageColor3 = WHITE,
                ScaleType = Enum.ScaleType.Fit
            }, header)

            local brand = text(header, "Brand", TEXT.Brand, UDim2.fromOffset(104, 20), UDim2.fromOffset(220, 30), 26, WHITE, "Bold", true)
            local brandLine = new("Frame", {
                Name = "BrandLine",
                Position = UDim2.fromOffset(104, 54),
                Size = UDim2.fromOffset(202, 1),
                BackgroundColor3 = Color3.fromRGB(200, 200, 200),
                BorderSizePixel = 0
            }, header)
            local subTitle = text(header, "SubTitle", TEXT.Sub, UDim2.fromOffset(105, 58), UDim2.fromOffset(230, 14), 9, TXT_DIM, "Medium", true)

            local pill = new("Frame", {
                Name = "SecureBadge",
                Position = UDim2.fromOffset(432, 37),
                Size = UDim2.fromOffset(95, 25),
                BackgroundTransparency = 1,
                BorderSizePixel = 0
            }, header)
            corner(pill, true)
            new("UIStroke", { Color = Color3.fromRGB(200, 200, 200), Thickness = 1, ApplyStrokeMode = Enum.ApplyStrokeMode.Border }, pill)

            local shackle = new("Frame", {
                Name = "LockShackle",
                Position = UDim2.fromOffset(16, 5),
                Size = UDim2.fromOffset(6, 9),
                BackgroundTransparency = 1,
                BorderSizePixel = 0,
                ZIndex = 1
            }, pill)
            corner(shackle, 3)
            new("UIStroke", { Color = WHITE, Thickness = 1.5, ApplyStrokeMode = Enum.ApplyStrokeMode.Border }, shackle)
            local lockBody = new("Frame", {
                Name = "LockBody",
                Position = UDim2.fromOffset(14, 11),
                Size = UDim2.fromOffset(10, 8),
                BackgroundColor3 = WHITE,
                BorderSizePixel = 0,
                ZIndex = 2
            }, pill)
            corner(lockBody, 2)
            text(pill, "SecureText", TEXT.Secure, UDim2.fromOffset(31, 0), UDim2.fromOffset(60, 25), 10, WHITE, "Bold", true)

            new("Frame", {
                Name = "Separator",
                Position = UDim2.fromOffset(33, 93),
                Size = UDim2.fromOffset(494, 1),
                BackgroundColor3 = Color3.fromRGB(46, 46, 46),
                BorderSizePixel = 0
            }, header)

            ------------------------------------------------------------------
            -- Cards: game detected + place id
            ------------------------------------------------------------------
            local cards = group("Cards")

            local function card(x, title, weight)
                local item = new("Frame", {
                    Name = title,
                    Position = UDim2.fromOffset(x, 111),
                    Size = UDim2.fromOffset(241, 70),
                    BackgroundColor3 = BG_CARD,
                    BorderSizePixel = 0
                }, cards)
                corner(item, 12)
                new("UIStroke", { Color = LINE, Thickness = 1, ApplyStrokeMode = Enum.ApplyStrokeMode.Border }, item)
                text(item, "Title", title, UDim2.fromOffset(18, 11), UDim2.new(1, -36, 0, 14), 9, TXT_DIM, "Medium", true)
                return item
            end

            local gameCard = card(33, TEXT.GameLabel)
            local placeCard = card(286, TEXT.PlaceLabel)

            local nameSize = math.clamp(math.floor(205 / (math.max(#map.Name, 1) * 0.66)), 12, 21)
            local gameValue = text(gameCard, "Value", "", UDim2.fromOffset(18, 28), UDim2.new(1, -36, 0, 26), nameSize, WHITE, "SemiBold", true)
            gameValue.TextTruncate = Enum.TextTruncate.AtEnd

            local idSize = math.clamp(math.floor(205 / (math.max(#placeId, 1) * 0.72)), 12, 21)
            local placeValue = text(placeCard, "Value", "", UDim2.fromOffset(18, 28), UDim2.new(1, -36, 0, 26), idSize, WHITE, "Bold", true)
            placeValue.RichText = true

            ------------------------------------------------------------------
            -- Progress + status line
            ------------------------------------------------------------------
            local prog = group("Progress")

            text(prog, "DownloadLabel", TEXT.DownloadLabel, UDim2.fromOffset(33, 203), UDim2.fromOffset(220, 18), 9, TXT_DIM, "Medium", true)
            local percent = text(prog, "Percent", "0%", UDim2.fromOffset(447, 201), UDim2.fromOffset(80, 22), 15, WHITE, "Bold", true, Enum.TextXAlignment.Right)

            local track = new("Frame", {
                Name = "ProgressTrack",
                Position = UDim2.fromOffset(33, 233),
                Size = UDim2.fromOffset(494, 8),
                BackgroundColor3 = TRACK,
                BorderSizePixel = 0
            }, prog)
            corner(track, true)
            local fill = new("Frame", {
                Name = "ProgressFill",
                Size = UDim2.new(0, 0, 1, 0),
                BackgroundColor3 = WHITE,
                BorderSizePixel = 0
            }, track)
            corner(fill, true)

            local spinner = new("Frame", {
                Name = "Spinner",
                Position = UDim2.fromOffset(33, 254),
                Size = UDim2.fromOffset(14, 14),
                BackgroundTransparency = 1,
                BorderSizePixel = 0,
                Visible = false
            }, prog)
            corner(spinner, true)
            local spinnerStroke = new("UIStroke", { Color = WHITE, Thickness = 1.6, ApplyStrokeMode = Enum.ApplyStrokeMode.Border }, spinner)
            local spinnerGradient = new("UIGradient", {
                Transparency = NumberSequence.new({
                    NumberSequenceKeypoint.new(0, 0),
                    NumberSequenceKeypoint.new(0.45, 0.1),
                    NumberSequenceKeypoint.new(0.46, 0.85),
                    NumberSequenceKeypoint.new(1, 0.85)
                })
            }, spinnerStroke)
            TweenService:Create(spinnerGradient, TweenInfo.new(0.9, Enum.EasingStyle.Linear, Enum.EasingDirection.In, -1), {
                Rotation = 360
            }):Play()

            local statusCheck = new("Frame", {
                Name = "StatusCheck",
                Position = UDim2.fromOffset(33, 254),
                Size = UDim2.fromOffset(14, 14),
                BackgroundTransparency = 1,
                BorderSizePixel = 0,
                Visible = false
            }, prog)
            buildCheck(statusCheck, 14, WHITE)

            local statusGlyph = text(prog, "StatusGlyph", "!", UDim2.fromOffset(33, 252), UDim2.fromOffset(14, 18), 13, AMBER, "Bold", false, Enum.TextXAlignment.Center)
            statusGlyph.Visible = false

            local statusLabel = text(prog, "Status", "", UDim2.fromOffset(59, 252), UDim2.fromOffset(310, 18), 12, WHITE, "Medium", true)
            statusLabel.TextTruncate = Enum.TextTruncate.AtEnd
            local sizeLabel = text(prog, "SizeInfo", "", UDim2.fromOffset(367, 252), UDim2.fromOffset(160, 18), 9, TXT_DIM, "Medium", true, Enum.TextXAlignment.Right)

            local function setStatus(kind, str)
                statusLabel.Text = str
                spinner.Visible = kind == "spin"
                statusCheck.Visible = kind == "ok"
                statusGlyph.Visible = kind == "warn" or kind == "error"
                local color = WHITE
                if kind == "warn" then color = AMBER end
                if kind == "error" then color = RED end
                statusGlyph.TextColor3 = color
                statusLabel.TextColor3 = color
            end

            ------------------------------------------------------------------
            -- Steps: DETECT / CONNECT / DOWNLOAD / READY
            ------------------------------------------------------------------
            local stepsGroup = group("Steps")
            local stepNames = { "DETECT", "CONNECT", "DOWNLOAD", "READY" }
            local steps = {}

            for index, name in ipairs(stepNames) do
                local x = 33 + (index - 1) * 125
                local ring = new("Frame", {
                    Name = "Step" .. name,
                    Position = UDim2.fromOffset(x, 294),
                    Size = UDim2.fromOffset(16, 16),
                    BackgroundColor3 = WHITE,
                    BackgroundTransparency = 1,
                    BorderSizePixel = 0
                }, stepsGroup)
                corner(ring, true)
                local ringStroke = new("UIStroke", { Color = STEP_OFF, Thickness = 1.5, ApplyStrokeMode = Enum.ApplyStrokeMode.Border }, ring)
                local dot = new("Frame", {
                    AnchorPoint = Vector2.new(0.5, 0.5),
                    Position = UDim2.fromScale(0.5, 0.5),
                    Size = UDim2.fromOffset(6, 6),
                    BackgroundColor3 = WHITE,
                    BorderSizePixel = 0,
                    Visible = false
                }, ring)
                corner(dot, true)
                local checkHolder = new("Frame", {
                    BackgroundTransparency = 1,
                    BorderSizePixel = 0,
                    Size = UDim2.fromScale(1, 1),
                    Visible = false
                }, ring)
                buildCheck(checkHolder, 16, BG_PANEL)
                local label = text(stepsGroup, "Label" .. name, name, UDim2.fromOffset(x + 26, 293), UDim2.fromOffset(90, 18), 10, TXT_OFF, "Medium", true)
                steps[index] = { ring = ring, stroke = ringStroke, dot = dot, check = checkHolder, label = label }
            end

            local function setStep(index, state)
                local step = steps[index]
                if not step then return end
                if state == "done" then
                    step.ring.BackgroundTransparency = 0
                    step.stroke.Color = WHITE
                    step.dot.Visible = false
                    step.check.Visible = true
                    step.label.TextColor3 = WHITE
                elseif state == "active" then
                    step.ring.BackgroundTransparency = 1
                    step.stroke.Color = Color3.fromRGB(235, 235, 235)
                    step.dot.Visible = true
                    step.check.Visible = false
                    step.label.TextColor3 = WHITE
                else
                    step.ring.BackgroundTransparency = 1
                    step.stroke.Color = STEP_OFF
                    step.dot.Visible = false
                    step.check.Visible = false
                    step.label.TextColor3 = TXT_OFF
                end
            end

            ------------------------------------------------------------------
            -- Smooth progress bar
            ------------------------------------------------------------------
            local shown, target = 0, 0
            local connection = RunService.Heartbeat:Connect(function(dt)
                shown = shown + (target - shown) * math.min(1, dt * 7)
                if math.abs(target - shown) < 0.0005 then shown = target end
                fill.Size = UDim2.new(shown, 0, 1, 0)
                percent.Text = string.format("%d%%", math.floor(shown * 100 + 0.5))
            end)

            gui.Parent = parent

            ------------------------------------------------------------------
            -- Public API used by the loader flow below
            ------------------------------------------------------------------
            local ui = {}
            local creeping = false
            local closed = false

            function ui.intro()
                brand.Position = UDim2.fromOffset(94, 20)
                subTitle.Position = UDim2.fromOffset(95, 58)
                brandLine.Size = UDim2.fromOffset(0, 1)

                tween(backdrop, 0.3, { GroupTransparency = 0 }, Enum.EasingStyle.Sine)
                tween(bigLogo, 1.0, { ImageTransparency = 0.975 }, Enum.EasingStyle.Sine)
                task.wait(0.3)

                panel.Position = UDim2.new(0.5, 0, 0.5, 14)
                tween(panel, 0.4, { BackgroundTransparency = 0, Position = UDim2.fromScale(0.5, 0.5) })
                tween(panelStroke, 0.4, { Transparency = 0.3 })
                task.wait(0.25)

                tween(header, 0.35, { GroupTransparency = 0 })
                tween(brand, 0.45, { Position = UDim2.fromOffset(104, 20) })
                tween(subTitle, 0.45, { Position = UDim2.fromOffset(105, 58) })
                tween(brandLine, 0.5, { Size = UDim2.fromOffset(202, 1) })
                task.wait(0.2)
                tween(cards, 0.35, { GroupTransparency = 0 })
                task.wait(0.12)
                tween(prog, 0.35, { GroupTransparency = 0 })
                task.wait(0.12)
                tween(stepsGroup, 0.35, { GroupTransparency = 0 })
                task.wait(0.25)
            end

            function ui.detect()
                setStep(1, "active")
                setStatus("spin", TEXT.Detecting)
                target = 0.1

                local typingDone = false
                task.spawn(function()
                    local name = map.Name
                    local count = utf8.len(name) or #name
                    local delay = math.min(0.05, 0.7 / math.max(count, 1))
                    for i = 1, count do
                        gameValue.Text = prefix(name, i) .. "|"
                        task.wait(delay)
                    end
                    gameValue.Text = name
                    typingDone = true
                end)

                local length = #placeId
                local frames = 20
                for frame = 1, frames do
                    local locked = math.floor(length * frame / frames)
                    local parts = {}
                    for i = 1, length do
                        if i <= locked then
                            parts[#parts + 1] = placeId:sub(i, i)
                        else
                            parts[#parts + 1] = '<font color="rgb(85,85,85)">' .. math.random(0, 9) .. "</font>"
                        end
                    end
                    placeValue.Text = table.concat(parts)
                    task.wait(0.045)
                end
                placeValue.Text = placeId

                while not typingDone do task.wait(0.03) end
                setStep(1, "done")
            end

            function ui.connect()
                setStep(2, "active")
                setStatus("spin", TEXT.Connecting)
                target = 0.22
                task.wait(0.55)
                setStep(2, "done")
            end

            function ui.download()
                setStep(3, "active")
                setStatus("spin", TEXT.Downloading)
                creeping = true
                task.spawn(function()
                    while creeping and not closed do
                        target = target + (0.86 - target) * 0.05
                        task.wait(0.1)
                    end
                end)
            end

            function ui.downloaded(bytes)
                creeping = false
                target = 0.94
                local kb = withCommas(math.max(1, math.floor(bytes / 1024 + 0.5)))
                sizeLabel.Text = kb .. " KB / " .. kb .. " KB"
            end

            function ui.verify()
                setStatus("spin", TEXT.Verifying)
                target = 0.99
                task.wait(0.4)
            end

            function ui.ready()
                setStep(3, "done")
                setStep(4, "active")
                target = 1
                setStatus("ok", TEXT.Loaded)
                task.wait(0.25)
                setStep(4, "done")
                task.wait(0.5)
            end

            function ui.fail(message)
                creeping = false
                setStatus("error", message)
                fill.BackgroundColor3 = RED
                target = 1
                task.wait(2.5)
            end

            function ui.notice(message)
                creeping = false
                setStatus("warn", message)
                fill.BackgroundColor3 = AMBER
                target = 1
                task.wait(3)
            end

            function ui.close()
                if closed then return end
                closed = true
                creeping = false
                tween(panel, 0.3, { BackgroundTransparency = 1 })
                tween(panelStroke, 0.3, { Transparency = 1 })
                for _, item in ipairs({ header, cards, prog, stepsGroup }) do
                    tween(item, 0.25, { GroupTransparency = 1 })
                end
                tween(bigLogo, 0.3, { ImageTransparency = 0.9 }, Enum.EasingStyle.Sine)
                task.wait(0.35)
                tween(backdrop, 0.2, { GroupTransparency = 1 }, Enum.EasingStyle.Sine)
                task.wait(0.22)
                connection:Disconnect()
                gui:Destroy()
            end

            return ui
        end

        ----------------------------------------------------------------------
        -- Loader flow: download -> compile -> run (UI only reflects progress)
        ----------------------------------------------------------------------
        task.spawn(function()
            local uiOk, ui = pcall(buildUi)
            if not uiOk or type(ui) ~= "table" then
                warn("[Pryvex Map Loader] UI error: " .. tostring(ui))
                ui = nil
            end

            local function U(name, ...)
                if not ui then return end
                local ok, err = pcall(ui[name], ...)
                if not ok then
                    warn("[Pryvex Map Loader] UI error: " .. tostring(err))
                end
            end

            if map.URL == "" then
                U("intro")
                U("detect")
                U("connect")
                U("notice", TEXT.NoLink)
                U("close")
                return
            end

            local download = { done = false, failed = false, source = nil }
            task.spawn(function()
                local downloadOk, source = pcall(function()
                    return game:HttpGet(map.URL)
                end)
                if downloadOk and type(source) == "string" and source ~= "" then
                    download.source = source
                else
                    download.failed = true
                end
                download.done = true
            end)

            U("intro")
            U("detect")
            U("connect")
            U("download")
            while not download.done do task.wait(0.05) end

            if download.failed then
                U("fail", TEXT.DownloadFailed)
                U("close")
                return
            end

            U("downloaded", #download.source)
            U("verify")

            local compileOk, scriptFunction = pcall(loadstring, download.source)
            if not compileOk or type(scriptFunction) ~= "function" then
                U("fail", TEXT.CompileFailed)
                U("close")
                return
            end

            U("ready")
            U("close")

            local runOk, runError = pcall(scriptFunction)
            if not runOk then
                warn("[Pryvex Map Loader] " .. tostring(runError))
            end
        end)
    end
end



-- Pryvex runs without the external UI library.

if type(License.startMonitor) == "function" then
    License.startMonitor(function(code, serverMessage)
        local reasons = {
            KEY_INVALID = "License key is invalid.",
            KEY_DELETED = "License key was deleted.",
            KEY_DISABLED = "License key was disabled.",
            KEY_BANNED = "License key was banned.",
            KEY_EXPIRED = "License key expired.",
            DEVICE_MISMATCH = "License key is bound to another device.",
            DEVICE_INVALID = "Device identifier is invalid."
        }
        local reason = reasons[code] or serverMessage or "License is no longer valid."

        pcall(function()
            game:GetService("StarterGui"):SetCore("SendNotification", {
                Title = "Pryvex License",
                Text = reason,
                Duration = 5
            })
        end)

        task.wait(1.5)
        pcall(function()
            game:GetService("Players").LocalPlayer:Kick(reason)
        end)
    end, 0.5)
end

return License
