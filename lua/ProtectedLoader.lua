-- Pryvex Protected Pre-Loader
-- Verifies the Premium license, redeems the protected handoff code,
-- compiles the returned source, then runs it.
-- Delivered client code can still be inspected at runtime; this is not DRM.

local env = (getgenv and getgenv()) or _G
local HttpService = game:GetService("HttpService")
local Players = game:GetService("Players")
local ENDPOINT = "https://yfsmtoetvajschaeyagc.supabase.co/functions/v1/script-gate"
local LICENSE_MODULE_URL = "https://raw.githubusercontent.com/CallMeJackTH/Pryvex-License-System/main/lua/PryvexLicense.lua"
local DEVICE_FILE = "Pryvex_DeviceId.txt"

local function getRequest()
    if syn and type(syn.request) == "function" then return syn.request end
    if type(http_request) == "function" then return http_request end
    if type(request) == "function" then return request end
    return nil
end

local function stop(message)
    warn("[Pryvex Protected] " .. tostring(message))
    return nil
end

-- ============================================================================
--  PRYVEX </>  loading screen  -  "Sisyphus" black & white ink style
--  Everything is built from Instances, only the brand icon is an asset.
--  The scene is drawn on a 1024x572 stage that auto-scales to any screen.
-- ============================================================================
local TweenService = game:GetService("TweenService")
local RunService = game:GetService("RunService")

local ICON_ID = "rbxassetid://127972121421541"
local TITLE_MAIN = "PRYVEX"
local TITLE_TAG = "</>"

local STAGE_W, STAGE_H = 1024, 572
local SLOPE_DEG = -35
local UX, UY = math.cos(math.rad(SLOPE_DEG)), math.sin(math.rad(SLOPE_DEG))

local BLACK = Color3.new(0, 0, 0)
local WHITE = Color3.new(1, 1, 1)
local function gray(v) return Color3.fromRGB(v, v, v) end
local function pickFont(...)
    for _, name in ipairs({...}) do
        local ok, font = pcall(function() return Enum.Font[name] end)
        if ok and font then return font end
    end
    return Enum.Font.GothamBold
end
local TITLE_FONT = pickFont("BebasNeue", "Oswald", "RobotoCondensed", "GothamBlack")
local BAR_FONT = pickFont("Michroma", "Jura", "GothamBold")

local function make(class, props, parent)
    local inst = Instance.new(class)
    for k, v in pairs(props) do inst[k] = v end
    inst.Parent = parent
    return inst
end

local function round(inst, radius)
    return make("UICorner", { CornerRadius = radius }, inst)
end

local function outline(inst, color, thickness, transparency)
    return make("UIStroke", {
        Color = color, Thickness = thickness, Transparency = transparency or 0,
    }, inst)
end

local function circle(parent, cx, cy, d, color, transparency, z)
    local f = make("Frame", {
        AnchorPoint = Vector2.new(0.5, 0.5),
        Position = UDim2.fromOffset(cx, cy),
        Size = UDim2.fromOffset(d, d),
        BackgroundColor3 = color,
        BackgroundTransparency = transparency or 0,
        BorderSizePixel = 0,
        ZIndex = z or 1,
    }, parent)
    round(f, UDim.new(0.5, 0))
    return f
end

-- A capsule drawn from point (x1,y1) to (x2,y2): used for the body parts.
local function limb(parent, x1, y1, x2, y2, thick, z)
    local dx, dy = x2 - x1, y2 - y1
    local len = math.sqrt(dx * dx + dy * dy)
    local f = make("Frame", {
        AnchorPoint = Vector2.new(0.5, 0.5),
        Position = UDim2.fromOffset((x1 + x2) / 2, (y1 + y2) / 2),
        Size = UDim2.fromOffset(len + thick * 0.6, thick),
        Rotation = math.deg(math.atan2(dy, dx)),
        BackgroundColor3 = WHITE,
        BorderSizePixel = 0,
        ZIndex = z or 1,
    }, parent)
    round(f, UDim.new(0.5, 0))
    outline(f, BLACK, 2)
    make("UIGradient", {
        Color = ColorSequence.new(gray(238), gray(110)),
        Rotation = 90,
    }, f)
    return f
end

-- Rectangle whose top edge passes through (ax,ay) at the given angle.
local function edgeRect(parent, ax, ay, angleDeg, w, h, t, z)
    local th = math.rad(angleDeg)
    local mx, my = ax + math.cos(th) * t, ay + math.sin(th) * t
    local vx, vy = (h / 2) * math.sin(th), -(h / 2) * math.cos(th)
    return make("Frame", {
        AnchorPoint = Vector2.new(0.5, 0.5),
        Position = UDim2.fromOffset(mx - vx, my - vy),
        Size = UDim2.fromOffset(w, h),
        Rotation = angleDeg,
        BorderSizePixel = 0,
        BackgroundColor3 = WHITE,
        ZIndex = z or 1,
    }, parent)
end

local gui, root, fillBar, barLabel, statusLabel, detailLabel, loopConn
local targetPct, shownPct = 4, 0

local function buildRamp(stage)
    local rng = Random.new(42)
    local W, H = 2200, 1000
    local ramp = edgeRect(stage, 430, 490, SLOPE_DEG, W, H, 450, 2)
    ramp.Name = "Slope"
    make("UIGradient", {
        Color = ColorSequence.new({
            ColorSequenceKeypoint.new(0, gray(214)),
            ColorSequenceKeypoint.new(0.16, gray(150)),
            ColorSequenceKeypoint.new(0.42, gray(38)),
            ColorSequenceKeypoint.new(1, gray(4)),
        }),
        Rotation = 90,
    }, ramp)
    outline(ramp, BLACK, 3)

    -- local x runs along the slope, local y runs down into the rock
    -- (visible part of the slope is roughly x = 450 .. 1900)
    for _ = 1, 150 do -- ink hatching parallel to the slope
        local len = rng:NextNumber(50, 280)
        make("Frame", {
            Position = UDim2.fromOffset(rng:NextNumber(380, 1950), rng:NextNumber(6, 620)),
            Size = UDim2.fromOffset(len, rng:NextInteger(1, 2)),
            Rotation = rng:NextNumber(-3, 3),
            BackgroundColor3 = BLACK,
            BackgroundTransparency = rng:NextNumber(0.3, 0.8),
            BorderSizePixel = 0,
        }, ramp)
    end

    for _ = 1, 120 do -- rock chunks
        local x = rng:NextNumber(420, 1950)
        local y = rng:NextNumber(10, 560)
        local sx, sy = rng:NextNumber(18, 74), rng:NextNumber(12, 42)
        local lit = math.clamp(math.floor(232 - y * 0.30), 70, 232)
        local rock = make("Frame", {
            Position = UDim2.fromOffset(x, y),
            Size = UDim2.fromOffset(sx, sy),
            Rotation = rng:NextNumber(-28, 28),
            BackgroundColor3 = gray(lit),
            BorderSizePixel = 0,
        }, ramp)
        round(rock, UDim.new(0, rng:NextInteger(5, 12)))
        outline(rock, BLACK, 2)
        make("UIGradient", {
            Color = ColorSequence.new(WHITE, gray(150)),
            Rotation = rng:NextInteger(30, 120),
        }, rock)
    end

    for _ = 1, 40 do -- dark pits
        local s = rng:NextNumber(10, 34)
        local pit = make("Frame", {
            Position = UDim2.fromOffset(rng:NextNumber(420, 1950), rng:NextNumber(14, 520)),
            Size = UDim2.fromOffset(s * 1.5, s),
            Rotation = rng:NextNumber(-20, 20),
            BackgroundColor3 = BLACK,
            BackgroundTransparency = 0.1,
            BorderSizePixel = 0,
        }, ramp)
        round(pit, UDim.new(0.5, 0))
    end
end

local function buildHero(stage, rng)
    local pusher = make("Frame", {
        Name = "Pusher", BackgroundTransparency = 1,
        Position = UDim2.fromOffset(0, 0), Size = UDim2.fromOffset(0, 0), ZIndex = 5,
    }, stage)

    -- ----- the boulder ------------------------------------------------------
    local BCx, BCy, BD = 668, 168, 230
    local R = BD / 2
    local boulder = circle(pusher, BCx, BCy, BD, gray(238), 0, 4)
    for _ = 1, 30 do
        local a = rng:NextNumber(0, math.pi * 2)
        local r = R * 0.72 * math.sqrt(rng:NextNumber())
        local d = rng:NextNumber(10, 40)
        local c = circle(boulder, R + math.cos(a) * r, R + math.sin(a) * r, d,
            gray(rng:NextInteger(150, 215)), 0.1)
        outline(c, BLACK, 1.5)
        circle(c, d * 0.42, d * 0.42, d * 0.32, WHITE, 0.25)
    end
    for _ = 1, 70 do
        local a = rng:NextNumber(0, math.pi * 2)
        local r = R * 0.9 * math.sqrt(rng:NextNumber())
        make("Frame", {
            AnchorPoint = Vector2.new(0.5, 0.5),
            Position = UDim2.fromOffset(R + math.cos(a) * r, R + math.sin(a) * r),
            Size = UDim2.fromOffset(rng:NextInteger(4, 16), 2),
            Rotation = rng:NextInteger(0, 180),
            BackgroundColor3 = BLACK,
            BackgroundTransparency = rng:NextNumber(0.1, 0.5),
            BorderSizePixel = 0,
        }, boulder)
    end
    local shade = circle(pusher, BCx, BCy, BD, BLACK, 0, 5)
    make("UIGradient", {
        Transparency = NumberSequence.new({
            NumberSequenceKeypoint.new(0, 1),
            NumberSequenceKeypoint.new(0.45, 0.86),
            NumberSequenceKeypoint.new(1, 0.3),
        }),
        Rotation = 45,
    }, shade)
    outline(shade, BLACK, 3.5)

    -- ----- the man ----------------------------------------------------------
    local S = { 553, 275 }   -- shoulder
    local H = { 503, 342 }   -- hip
    limb(pusher, H[1], H[2], 470, 415, 25, 1)      -- back leg
    limb(pusher, 470, 415, 437, 490, 18, 1)
    limb(pusher, H[1], H[2], 572, 350, 27, 2)      -- front leg
    limb(pusher, 572, 350, 526, 418, 19, 2)
    limb(pusher, S[1], S[2], H[1], H[2], 38, 3)    -- torso
    local head = circle(pusher, 545, 252, 31, gray(228), 0, 4)  -- head
    outline(head, BLACK, 2)
    limb(pusher, S[1] - 6, S[2] + 3, 563, 230, 15, 6)  -- arms
    limb(pusher, 563, 230, 572, 227, 14, 6)
    limb(pusher, S[1], S[2], 573, 265, 15, 6)
    limb(pusher, 573, 265, 582, 243, 14, 6)

    return pusher, boulder
end

local function createPreloader()
    local player = Players.LocalPlayer
    local parent
    pcall(function() parent = (gethui and gethui()) or game:GetService("CoreGui") end)
    if not parent and player then
        parent = player:FindFirstChildOfClass("PlayerGui")
    end
    if not parent then return end

    local old = parent:FindFirstChild("PryvexPreLoader")
    if old then old:Destroy() end

    local rng = Random.new(1337)

    gui = make("ScreenGui", {
        Name = "PryvexPreLoader", ResetOnSpawn = false, IgnoreGuiInset = true,
        DisplayOrder = 100000, ZIndexBehavior = Enum.ZIndexBehavior.Sibling,
    }, nil)

    root = make("CanvasGroup", {
        Name = "Root", Size = UDim2.fromScale(1, 1),
        BackgroundColor3 = gray(20), BorderSizePixel = 0, GroupTransparency = 1,
    }, gui)

    -- stars --------------------------------------------------------------
    for _ = 1, 80 do
        local s = rng:NextInteger(1, 3)
        local star = make("Frame", {
            Size = UDim2.fromOffset(s, s),
            Position = UDim2.fromScale(rng:NextNumber(), rng:NextNumber()),
            BackgroundColor3 = WHITE,
            BackgroundTransparency = rng:NextNumber(0.1, 0.6),
            BorderSizePixel = 0, ZIndex = 2,
        }, root)
        round(star, UDim.new(0.5, 0))
        TweenService:Create(star, TweenInfo.new(rng:NextNumber(1, 3),
            Enum.EasingStyle.Sine, Enum.EasingDirection.InOut, -1, true, rng:NextNumber(0, 2)),
            { BackgroundTransparency = 0.95 }):Play()
    end

    -- vignette -----------------------------------------------------------
    local function vignette(pos, size, rot)
        local f = make("Frame", {
            Position = pos, Size = size, BackgroundColor3 = BLACK,
            BorderSizePixel = 0, ZIndex = 3,
        }, root)
        make("UIGradient", { Transparency = NumberSequence.new(0.05, 1), Rotation = rot }, f)
    end
    vignette(UDim2.fromScale(0, 0), UDim2.fromScale(1, 0.3), 90)
    vignette(UDim2.fromScale(0, 0.7), UDim2.fromScale(1, 0.3), 270)
    vignette(UDim2.fromScale(0, 0), UDim2.fromScale(0.25, 1), 0)
    vignette(UDim2.fromScale(0.75, 0), UDim2.fromScale(0.25, 1), 180)

    -- stage (1024x572, scaled to fit) -------------------------------------
    local stage = make("Frame", {
        Name = "Stage", AnchorPoint = Vector2.new(0.5, 0.5),
        Position = UDim2.fromScale(0.5, 0.5),
        Size = UDim2.fromOffset(STAGE_W, STAGE_H),
        BackgroundTransparency = 1, ZIndex = 4,
    }, root)
    local uiScale = make("UIScale", {}, stage)
    local function fit()
        local a = root.AbsoluteSize
        uiScale.Scale = math.max(0.1, math.min(a.X / STAGE_W, a.Y / STAGE_H))
    end
    root:GetPropertyChangedSignal("AbsoluteSize"):Connect(fit)

    -- the glowing sun with the title --------------------------------------
    local SX, SY, SD = 355, 180, 236
    local glows = {}
    for i = 7, 1, -1 do
        local g = circle(stage, SX, SY, SD + i * 70, WHITE, 0.8 + i * 0.027, 1)
        glows[#glows + 1] = g
        TweenService:Create(g, TweenInfo.new(2.2, Enum.EasingStyle.Sine,
            Enum.EasingDirection.InOut, -1, true), { BackgroundTransparency = math.min(0.99, g.BackgroundTransparency + 0.035) }):Play()
    end
    local core = circle(stage, SX, SY, SD, WHITE, 0, 2)
    outline(core, WHITE, 8, 0.55)
    TweenService:Create(core, TweenInfo.new(2.2, Enum.EasingStyle.Sine,
        Enum.EasingDirection.InOut, -1, true), { Size = UDim2.fromOffset(SD + 10, SD + 10) }):Play()

    make("TextLabel", {
        Name = "Title", AnchorPoint = Vector2.new(0.5, 0.5),
        Position = UDim2.fromOffset(SX, SY - 10), Size = UDim2.fromOffset(SD, 90),
        BackgroundTransparency = 1, Font = TITLE_FONT, Text = TITLE_MAIN,
        TextColor3 = gray(10), TextSize = 82, ZIndex = 3,
    }, stage)
    make("TextLabel", {
        Name = "Tag", AnchorPoint = Vector2.new(0.5, 0.5),
        Position = UDim2.fromOffset(SX + 2, SY + 58), Size = UDim2.fromOffset(SD, 50),
        BackgroundTransparency = 1, Font = TITLE_FONT, Text = TITLE_TAG,
        TextColor3 = gray(10), TextSize = 54, ZIndex = 3,
    }, stage)

    -- slope, boulder, man ---------------------------------------------------
    buildRamp(stage)
    local pusher, boulder = buildHero(stage, rng)

    -- progress bar ------------------------------------------------------------
    local bar = make("Frame", {
        Name = "Bar", AnchorPoint = Vector2.new(0.5, 0.5),
        Position = UDim2.fromOffset(512, 531), Size = UDim2.fromOffset(501, 42),
        BackgroundColor3 = gray(14), BorderSizePixel = 0, ZIndex = 8,
    }, stage)
    round(bar, UDim.new(0, 10))
    outline(bar, WHITE, 2.5)
    local inner = make("Frame", {
        Position = UDim2.fromOffset(4, 4), Size = UDim2.new(1, -8, 1, -8),
        BackgroundTransparency = 1, ZIndex = 8,
    }, bar)
    fillBar = make("Frame", {
        Size = UDim2.fromScale(0.02, 1), BackgroundColor3 = WHITE,
        BorderSizePixel = 0, ZIndex = 8,
    }, inner)
    round(fillBar, UDim.new(0, 7))
    make("UIGradient", { Color = ColorSequence.new(gray(70), gray(200)) }, fillBar)
    barLabel = make("TextLabel", {
        Size = UDim2.fromScale(1, 1), BackgroundTransparency = 1,
        Font = BAR_FONT, Text = "LOADING... 0%",
        TextColor3 = WHITE, TextSize = 15, ZIndex = 9,
    }, bar)
    outline(barLabel, BLACK, 1.2, 0.35)

    statusLabel = make("TextLabel", {
        AnchorPoint = Vector2.new(0.5, 0.5), Position = UDim2.fromOffset(512, 489),
        Size = UDim2.fromOffset(700, 18), BackgroundTransparency = 1,
        Font = Enum.Font.GothamMedium, Text = "INITIALIZING",
        TextColor3 = gray(190), TextSize = 12, ZIndex = 8,
    }, stage)
    detailLabel = make("TextLabel", {
        AnchorPoint = Vector2.new(0.5, 0.5), Position = UDim2.fromOffset(512, 563),
        Size = UDim2.fromOffset(700, 14), BackgroundTransparency = 1,
        Font = Enum.Font.Gotham, Text = "",
        TextColor3 = gray(120), TextSize = 10, ZIndex = 8,
    }, stage)

    -- HUD (screen corners) --------------------------------------------------
    local icon = make("ImageLabel", {
        Name = "PryvexIcon", BackgroundTransparency = 1,
        Position = UDim2.fromOffset(24, 28), Size = UDim2.fromOffset(46, 46),
        Image = ICON_ID, ScaleType = Enum.ScaleType.Fit, ZIndex = 6,
    }, root)
    make("TextLabel", {
        BackgroundTransparency = 1, Position = UDim2.fromOffset(78, 30),
        Size = UDim2.fromOffset(200, 22), Font = TITLE_FONT,
        Text = TITLE_MAIN .. " " .. TITLE_TAG, TextColor3 = WHITE, TextSize = 20,
        TextXAlignment = Enum.TextXAlignment.Left, ZIndex = 6,
    }, root)
    make("TextLabel", {
        BackgroundTransparency = 1, Position = UDim2.fromOffset(78, 52),
        Size = UDim2.fromOffset(200, 16), Font = Enum.Font.GothamMedium,
        Text = "PREMIUM LOADER", TextColor3 = gray(140), TextSize = 10,
        TextXAlignment = Enum.TextXAlignment.Left, ZIndex = 6,
    }, root)
    make("TextLabel", {
        AnchorPoint = Vector2.new(1, 1), BackgroundTransparency = 1,
        Position = UDim2.new(1, -22, 1, -14), Size = UDim2.fromOffset(240, 14),
        Font = Enum.Font.Gotham, Text = "PLACE ID: " .. tostring(game.PlaceId),
        TextColor3 = gray(100), TextSize = 10, TextXAlignment = Enum.TextXAlignment.Right, ZIndex = 6,
    }, root)

    gui.Parent = parent
    fit()
    TweenService:Create(root, TweenInfo.new(0.5, Enum.EasingStyle.Quad), { GroupTransparency = 0 }):Play()

    -- animation loop ----------------------------------------------------------
    local t0, lastPct = os.clock(), -1
    loopConn = RunService.RenderStepped:Connect(function(dt)
        local t = os.clock() - t0
        boulder.Rotation = (t * 16) % 360                 -- the boulder keeps rolling
        local push = 5 * math.sin(t * 2.2)                -- man + boulder heave up the slope
        pusher.Position = UDim2.fromOffset(UX * push, UY * push)

        shownPct = shownPct + (targetPct - shownPct) * math.min(1, dt * 6)
        fillBar.Size = UDim2.new(math.clamp(shownPct / 100, 0.02, 1), 0, 1, 0)
        local pct = math.floor(shownPct + 0.5)
        if pct ~= lastPct then
            lastPct = pct
            barLabel.Text = "LOADING... " .. pct .. "%"
        end
    end)
end

local function setProgress(percent, status, detail)
    targetPct = math.clamp(tonumber(percent) or 0, 0, 100)
    if statusLabel then statusLabel.Text = string.upper(status or "") end
    if detailLabel then detailLabel.Text = detail or "" end
end

local function closePreloader()
    if not gui then return end
    local g, r, c = gui, root, loopConn
    gui = nil
    if r then
        TweenService:Create(r, TweenInfo.new(0.4, Enum.EasingStyle.Quad, Enum.EasingDirection.In),
            { GroupTransparency = 1 }):Play()
    end
    task.delay(0.45, function()
        if c then c:Disconnect() end
        g:Destroy()
    end)
end

createPreloader()
setProgress(8, "Checking environment", "Preparing executor connection...")

local httpRequest = getRequest()
if not httpRequest then
    setProgress(100, "Unsupported executor", "HTTP request function is unavailable.")
    task.wait(2)
    closePreloader()
    return stop("This executor does not expose a supported HTTP request function.")
end

-- A handoff code is required before any protected source can be delivered.
local code = env.PryvexHandoffCode
if type(code) ~= "string" or not code:match("^[%da-fA-F]+$") or #code ~= 64 then
    setProgress(100, "Missing access code", "Set getgenv().PryvexHandoffCode first.")
    task.wait(2)
    closePreloader()
    return stop("Set getgenv().PryvexHandoffCode to the code issued by the admin panel.")
end

-- Reuse the same executor-local device ID used by lua/loader.lua.
setProgress(18, "Preparing device", "Loading saved device identifier...")
if type(env.DeviceId) ~= "string" or #env.DeviceId < 8 then
    if type(isfile) ~= "function" or type(readfile) ~= "function" or type(writefile) ~= "function" then
        closePreloader()
        return stop("Executor must support isfile, readfile and writefile for device binding.")
    end
    local fileOk, deviceId = pcall(function()
        if isfile(DEVICE_FILE) then
            return readfile(DEVICE_FILE)
        end
        local newId = HttpService:GenerateGUID(false)
        writefile(DEVICE_FILE, newId)
        return newId
    end)
    if not fileOk or type(deviceId) ~= "string" or #deviceId < 8 then
        closePreloader()
        return stop("Could not create or read the saved device ID.")
    end
    env.DeviceId = deviceId
end

-- Verify the existing Premium license before redeeming the protected script.
setProgress(30, "Verifying license", "Contacting Pryvex license service...")
local licenseDownloadOk, licenseSource = pcall(function()
    return game:HttpGet(LICENSE_MODULE_URL)
end)
if not licenseDownloadOk or type(licenseSource) ~= "string" or licenseSource == "" then
    closePreloader()
    return stop("Could not download the license module.")
end

local licenseCompileOk, createLicense = pcall(loadstring, licenseSource)
if not licenseCompileOk or type(createLicense) ~= "function" then
    closePreloader()
    return stop("Could not compile the license module.")
end

local licenseInitOk, License = pcall(createLicense)
if not licenseInitOk or type(License) ~= "table" or type(License.verify) ~= "function" then
    closePreloader()
    return stop("License module did not initialize correctly.")
end

local verifyCallOk, valid, verifyCode, verifyMessage = pcall(License.verify)
if not verifyCallOk or valid ~= true then
    local reasons = {
        KEY_INVALID = "License key is invalid.",
        KEY_DELETED = "License key was deleted.",
        KEY_DISABLED = "License key is disabled.",
        KEY_BANNED = "License key is banned.",
        KEY_EXPIRED = "License key has expired.",
        DEVICE_MISMATCH = "License is bound to another device.",
        DEVICE_INVALID = "Device identifier is invalid."
    }
    local message = reasons[verifyCode] or verifyMessage or "License verification failed."
    setProgress(100, "License rejected", message)
    task.wait(2)
    closePreloader()
    return stop(message)
end

setProgress(48, "License verified", "Checking protected script access...")

local requestOk, response = pcall(function()
    return httpRequest({
        Url = ENDPOINT,
        Method = "POST",
        Headers = { ["Content-Type"] = "application/json" },
        Body = HttpService:JSONEncode({
            action = "redeem",
            code = code
        })
    })
end)

if not requestOk or type(response) ~= "table" then
    setProgress(100, "Connection failed", "Could not contact protected script service.")
    task.wait(2)
    closePreloader()
    return stop("Could not contact the protected script service.")
end

local status = tonumber(response.StatusCode or response.Status or 0) or 0
if status < 200 or status >= 300 then
    local message = "Access code rejected."
    if type(response.Body) == "string" then
        local decodedOk, decoded = pcall(function()
            return HttpService:JSONDecode(response.Body)
        end)
        if decodedOk and type(decoded) == "table" and decoded.error then
            message = tostring(decoded.error)
        end
    end
    setProgress(100, "Access denied", message)
    task.wait(2)
    closePreloader()
    return stop(message)
end

setProgress(72, "Downloading protected script", "Source received from Pryvex...")
local decodeOk, payload = pcall(function()
    return HttpService:JSONDecode(response.Body or "")
end)
if not decodeOk or type(payload) ~= "table" or payload.success ~= true
    or type(payload.source) ~= "string" or payload.source == "" then
    setProgress(100, "Invalid response", "Protected service returned an invalid payload.")
    task.wait(2)
    closePreloader()
    return stop("Protected service returned an invalid payload.")
end

-- Clear the local code after successful redemption. Permanent codes remain reusable
-- on the server; this only prevents accidental reuse by this running loader.
env.PryvexHandoffCode = nil

setProgress(88, "Compiling script", "Validating Lua source...")
local compileOk, chunk = pcall(loadstring, payload.source)
if not compileOk or type(chunk) ~= "function" then
    setProgress(100, "Compile failed", "The delivered script could not be compiled.")
    task.wait(2)
    closePreloader()
    return stop("Could not compile the delivered Lua script.")
end

setProgress(96, "Starting script", "Protected script is ready.")
task.wait(0.35)
closePreloader()

local runOk, result = pcall(chunk)
if not runOk then
    return stop("Script error: " .. tostring(result))
end

return result
