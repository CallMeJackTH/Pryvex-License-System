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
--  PRYVEX loading screen  -  rebuilt frame-by-frame from the reference GIF
--  (130 frames @ 20fps).  Stage is 960x540 and is scaled to fit any screen,
--  the rest of the screen is pure black so it always looks full-screen.
-- ============================================================================
local TweenService = game:GetService("TweenService")
local RunService = game:GetService("RunService")

-- ---------------------------------------------------------------- config ----
local ICON_ID = "rbxassetid://127972121421541"      -- the "P" logo
local EINSTEIN_ID = "rbxassetid://125501114682515"  -- Einstein picture
local SHOW_STATUS = true       -- small status text + thin progress line at the bottom
local MIN_EXIT_FRAME = 100     -- animation frames that must play before the exit glitch

-- --------------------------------------------------------------- constants --
local FRAME_T = 0.05
local SW, SH = 960, 540
local SX, SY = 14, -31                       -- centres the finished composition
local LOGO_W, LOGO_H = 428, 305              -- size of the big "P"
local BIG = Vector2.new(480, 269.5)
local FIN = Vector2.new(271 + SX, 169.5 + SY)
local FIN_SCALE = 258 / 428
local PRY_X0, PRY_X1 = 73, 500
local LIC_X0, LIC_X1 = 84, 485

local BLACK = Color3.new(0, 0, 0)
local WHITE = Color3.new(1, 1, 1)
local function gray(v) return Color3.fromRGB(v, v, v) end

-- the P is made of two pieces (hook + stem) that fly in separately.
-- {y0, y1, hookX0, hookX1, stemX0, stemX1}   (pixels inside the 428x305 logo)
local BANDS = {
    {0,98,3,429,nil,nil},
    {98,104,311,393,77,202},
    {104,110,308,390,74,196},
    {110,116,305,387,72,189},
    {116,122,302,384,69,181},
    {122,128,296,381,67,174},
    {128,134,195,378,64,167},
    {134,140,188,375,62,160},
    {140,146,180,372,60,157},
    {146,152,173,370,57,155},
    {152,158,166,366,55,152},
    {158,164,162,361,52,149},
    {164,170,159,355,50,147},
    {170,176,156,348,48,144},
    {176,182,153,339,45,142},
    {182,188,151,327,43,139},
    {188,194,148,311,41,136},
    {194,200,145,173,39,134},
    {200,206,142,164,36,131},
    {206,212,139,155,34,129},
    {212,218,137,147,32,126},
    {218,305,nil,nil,-1,123},
}

-- keyframes, in GIF frames  {frame, value}
local M_TBL = {{0,656},{1,535},{2,438},{3,352},{4,277},{5,218},{6,170},{7,132},{8,100},{9,73},{10,49},{11,29},{12,13},{13,4},{14,0}}
local MOVE_TBL = {{32,0},{33,0.17},{34,0.379},{35,0.52},{36,0.637},{37,0.74},{38,0.823},{39,0.88},{40,0.927},{41,0.96},{42,0.984},{43,0.995},{44,1}}
local PRY_TBL = {{43,0},{44,0.35},{46,0.75},{47,0.93},{48,1}}
local LINE_TBL = {{50,0},{52,0.18},{54,0.55},{56,1}}
local LIC_TBL = {{54,0},{56,0.65},{58,0.9},{60,1}}
local EIN_TBL = {{49,0},{50,0.07},{52,0.31},{54,0.51},{56,0.66},{58,0.78},{60,0.88},{62,0.94},{64,0.99},{66,1}}
local SHINE_BRIGHT = {{0,255},{2,205},{6,150},{10,150},{14,210},{17,255}}
local SHINE_BAND = {{2,40},{6,450},{8,560}}
local EXIT_BRIGHT = {{0,1},{2,0.9},{4,0.7},{6,0.5},{8,0.3},{10,0.1},{11,0}}

local function interp(tbl, f)
    local n = #tbl
    if f <= tbl[1][1] then return tbl[1][2] end
    if f >= tbl[n][1] then return tbl[n][2] end
    for i = 1, n - 1 do
        local a, b = tbl[i], tbl[i + 1]
        if f <= b[1] then
            local u = (f - a[1]) / (b[1] - a[1])
            return a[2] + (b[2] - a[2]) * u
        end
    end
    return tbl[n][2]
end

-- ----------------------------------------------------------------- helpers --
local function make(class, props, parent)
    local inst = Instance.new(class)
    for k, v in pairs(props) do inst[k] = v end
    inst.Parent = parent
    return inst
end

local function mont(weight, italic)
    local ok, face = pcall(function()
        return Font.new("rbxasset://fonts/families/Montserrat.json", weight,
            italic and Enum.FontStyle.Italic or Enum.FontStyle.Normal)
    end)
    if ok and face then return face end
    return Font.fromEnum(Enum.Font.GothamBlack)
end

local function newTint(list, obj, left, width)
    local g = make("UIGradient", { Enabled = false }, obj)
    list[#list + 1] = { grad = g, left = left, width = width }
end

local PRY_LETTERS = { {"P", 93}, {"R", 164}, {"Y", 240.5}, {"V", 312.5}, {"E", 377.5}, {"X", 446} }
local LIC_LETTERS = { {"L", 84.5}, {"I", 140.5}, {"C", 198.5}, {"E", 261}, {"N", 324.5}, {"C", 391.5}, {"E", 454} }

-- Builds the whole composition. static=true gives the finished picture (used
-- for the glitch slices), static=false gives the animated one.
local function buildComp(parent, static)
    local C = { tints = {} }
    local pryParent, licParent = parent, parent
    if not static then
        C.pryClip = make("Frame", { BackgroundTransparency = 1, ClipsDescendants = true,
            Size = UDim2.fromOffset(0, SH), ZIndex = 3 }, parent)
        C.licClip = make("Frame", { BackgroundTransparency = 1, ClipsDescendants = true,
            Size = UDim2.fromOffset(0, SH), ZIndex = 3 }, parent)
        pryParent, licParent = C.pryClip, C.licClip
    end

    -- the P logo ---------------------------------------------------------------
    local logo = make("Frame", { Name = "Logo", AnchorPoint = Vector2.new(0.5, 0.5),
        Position = UDim2.fromOffset(BIG.X, BIG.Y), Size = UDim2.fromOffset(LOGO_W, LOGO_H),
        BackgroundTransparency = 1, ZIndex = 3 }, parent)
    local logoScale = make("UIScale", { Scale = 1 }, logo)
    local full = make("ImageLabel", { Size = UDim2.fromScale(1, 1), BackgroundTransparency = 1,
        Image = ICON_ID, ScaleType = Enum.ScaleType.Fit, Visible = false, ZIndex = 2 }, logo)
    if static then
        logo.Position = UDim2.fromOffset(FIN.X, FIN.Y)
        logoScale.Scale = FIN_SCALE
        full.Visible = true
    end
    C.logo, C.logoScale, C.full = logo, logoScale, full
    newTint(C.tints, full, 142 + SX, 258)

    if not static then
        local intro = make("Frame", { Size = UDim2.fromScale(1, 1), BackgroundTransparency = 1, ZIndex = 3 }, logo)
        C.intro = intro
        C.pieces = {}
        for k = 3, 0, -1 do
            local trans = (k == 0) and 0 or (0.5 + (k - 1) * 0.16)
            local pair = {}
            for _, kind in ipairs({ "hook", "stem" }) do
                local cont = make("Frame", { Size = UDim2.fromScale(1, 1), BackgroundTransparency = 1,
                    ZIndex = 10 - k }, intro)
                for _, b in ipairs(BANDS) do
                    local x0, x1
                    if kind == "hook" then x0, x1 = b[3], b[4] else x0, x1 = b[5], b[6] end
                    if x0 then
                        local band = make("Frame", { BackgroundTransparency = 1, ClipsDescendants = true,
                            Position = UDim2.fromOffset(x0, b[1]),
                            Size = UDim2.fromOffset(x1 - x0, b[2] - b[1]) }, cont)
                        make("ImageLabel", { BackgroundTransparency = 1, Image = ICON_ID,
                            ScaleType = Enum.ScaleType.Fit, ImageTransparency = trans,
                            Position = UDim2.fromOffset(-x0, -b[1]),
                            Size = UDim2.fromOffset(LOGO_W, LOGO_H) }, band)
                    end
                end
                pair[kind] = cont
            end
            C.pieces[k] = pair
        end
    end

    -- PRYVEX -------------------------------------------------------------------
    local facePry = mont(Enum.FontWeight.ExtraBold, true)
    for _, l in ipairs(PRY_LETTERS) do
        local lab = make("TextLabel", { AnchorPoint = Vector2.new(0.5, 0.5),
            Position = UDim2.fromOffset(l[2] + SX, 332 + SY), Size = UDim2.fromOffset(120, 120),
            BackgroundTransparency = 1, FontFace = facePry, Text = l[1], TextSize = 74,
            TextColor3 = WHITE, TextXAlignment = Enum.TextXAlignment.Center,
            TextYAlignment = Enum.TextYAlignment.Center, ZIndex = 3 }, pryParent)
        newTint(C.tints, lab, l[2] + SX - 30, 60)
    end

    -- thin line ----------------------------------------------------------------
    C.line = make("Frame", { Position = UDim2.fromOffset(75 + SX, 376 + SY),
        Size = UDim2.fromOffset(static and 390 or 0, 2), BackgroundColor3 = gray(150),
        BorderSizePixel = 0, ZIndex = 3 }, parent)
    newTint(C.tints, C.line, 75 + SX, 390)

    -- LICENCE ------------------------------------------------------------------
    local faceLic = mont(Enum.FontWeight.Medium, true)
    for _, l in ipairs(LIC_LETTERS) do
        local lab = make("TextLabel", { AnchorPoint = Vector2.new(0.5, 0.5),
            Position = UDim2.fromOffset(l[2] + SX, 403 + SY), Size = UDim2.fromOffset(80, 80),
            BackgroundTransparency = 1, FontFace = faceLic, Text = l[1], TextSize = 34,
            TextColor3 = WHITE, TextXAlignment = Enum.TextXAlignment.Center,
            TextYAlignment = Enum.TextYAlignment.Center, ZIndex = 3 }, licParent)
        newTint(C.tints, lab, l[2] + SX - 14, 28)
    end

    -- Einstein -----------------------------------------------------------------
    C.mask = make("Frame", { Position = UDim2.fromOffset(500 + SX, 94 + SY),
        Size = UDim2.fromOffset(450, static and 450 or 0), BackgroundTransparency = 1,
        ClipsDescendants = true, ZIndex = 2 }, parent)
    make("ImageLabel", { BackgroundTransparency = 1, Image = EINSTEIN_ID,
        ScaleType = Enum.ScaleType.Stretch, Position = UDim2.fromOffset(313 - 500, 16 - 94),
        Size = UDim2.fromOffset(726, 544), ZIndex = 1 }, C.mask)
    if not static then
        for y = 2, 440, 6 do  -- faint scanlines over the picture
            make("Frame", { Position = UDim2.fromOffset(0, y), Size = UDim2.fromOffset(450, 1),
                BackgroundColor3 = BLACK, BackgroundTransparency = 0.86, BorderSizePixel = 0,
                ZIndex = 2 }, C.mask)
        end
        C.einLine = make("Frame", { Position = UDim2.fromOffset(500 + SX, 94 + SY),
            Size = UDim2.fromOffset(450, 2), BackgroundColor3 = gray(205), BorderSizePixel = 0,
            Visible = false, ZIndex = 4 }, parent)
    end
    return C
end

local function buildStrips(parent)
    local strips = {}
    for y0 = 0, SH - 1, 18 do
        local strip = make("Frame", { Position = UDim2.fromOffset(0, y0),
            Size = UDim2.fromOffset(SW, math.min(18, SH - y0)), BackgroundTransparency = 1,
            ClipsDescendants = true }, parent)
        local holder = make("Frame", { Position = UDim2.fromOffset(0, -y0),
            Size = UDim2.fromOffset(SW, SH), BackgroundTransparency = 1 }, strip)
        buildComp(holder, true)
        strips[#strips + 1] = { strip = strip, holder = holder, y0 = y0 }
    end
    return strips
end

local function scramble(strips, rng)
    local i = 1
    while i <= #strips do
        local run = rng:NextInteger(1, 4)
        local r = rng:NextNumber()
        local dx, vis = 0, true
        if r < 0.16 then vis = false elseif r < 0.62 then dx = rng:NextInteger(-30, 36) end
        for j = i, math.min(#strips, i + run - 1) do
            strips[j].strip.Visible = vis
            strips[j].holder.Position = UDim2.fromOffset(dx, -strips[j].y0)
        end
        i = i + run
    end
end

-- ------------------------------------------------------------ animation -----
local function applyMain(C, fr)
    local jitter = (fr >= 16 and fr < 17)
    local introOn = fr >= 0 and (fr < 14.5 or jitter)
    C.intro.Visible = introOn
    C.full.Visible = (fr >= 14.5) and not jitter
    if introOn then
        local m = interp(M_TBL, fr)
        local vel = math.max(0, interp(M_TBL, fr - 0.5) - interp(M_TBL, fr + 0.5))
        local jh, js = 0, 0
        if jitter then jh, js = 37, -17 end
        for k = 0, 3 do
            local mk = m + k * 0.5 * vel
            C.pieces[k].hook.Position = UDim2.fromOffset(mk + jh, -0.18 * mk)
            C.pieces[k].stem.Position = UDim2.fromOffset(-mk + js, 0.45 * mk)
        end
    end

    local p = interp(MOVE_TBL, fr)
    C.logo.Position = UDim2.fromOffset(BIG.X + (FIN.X - BIG.X) * p, BIG.Y + (FIN.Y - BIG.Y) * p)
    C.logoScale.Scale = 1 + (FIN_SCALE - 1) * p

    C.pryClip.Size = UDim2.fromOffset(PRY_X0 + interp(PRY_TBL, fr) * (PRY_X1 - PRY_X0), SH)
    C.licClip.Size = UDim2.fromOffset(LIC_X0 + interp(LIC_TBL, fr) * (LIC_X1 - LIC_X0), SH)
    C.line.Size = UDim2.fromOffset(390 * interp(LINE_TBL, fr), 2)

    local prog = interp(EIN_TBL, fr)
    local h = (prog >= 1) and 450 or 432 * prog
    C.mask.Size = UDim2.fromOffset(450, h)
    C.einLine.Visible = prog > 0 and prog < 1
    C.einLine.Position = UDim2.fromOffset(500 + SX, 94 + SY + h - 1)
end

local function applyShine(C, b, bandX)
    local v = math.floor(b + 0.5)
    local base = Color3.fromRGB(v, v, v)
    for _, e in ipairs(C.tints) do
        local s = (bandX - e.left) / e.width
        local bw = math.min(0.9, 70 / e.width)
        e.grad.Color = ColorSequence.new({
            ColorSequenceKeypoint.new(0, base),
            ColorSequenceKeypoint.new(0.5 - bw / 2, base),
            ColorSequenceKeypoint.new(0.5, WHITE),
            ColorSequenceKeypoint.new(0.5 + bw / 2, base),
            ColorSequenceKeypoint.new(1, base),
        })
        e.grad.Offset = Vector2.new(math.clamp(s - 0.5, -1, 1), 0)
        e.grad.Enabled = true
    end
end

local function clearShine(C)
    for _, e in ipairs(C.tints) do e.grad.Enabled = false end
end

-- ------------------------------------------------------------------ state ----
local S = { target = 4, shown = 0 }

local function cleanup()
    if S.conn then S.conn:Disconnect() S.conn = nil end
    if S.gui then S.gui:Destroy() S.gui = nil end
end

local function startLoop()
    local rng = Random.new()
    local settled, lastShine, strips, glitchOn, lastG, finished = false, false, nil, false, -1, false
    S.conn = RunService.RenderStepped:Connect(function(dt)
        local now = os.clock()
        local fr = (now - S.t0) / FRAME_T

        S.shown = S.shown + (S.target - S.shown) * math.min(1, dt * 6)
        if S.fill then S.fill.Size = UDim2.fromScale(math.clamp(S.shown / 100, 0, 1), 1) end

        if not settled then
            applyMain(S.comp, math.min(fr, 70))
            if fr >= 70 then settled = true end
        end

        if S.exitAt then
            local g = (now - S.exitAt) / FRAME_T
            if lastShine then clearShine(S.comp) lastShine = false end
            if not strips then strips = buildStrips(S.glitchLayer) end
            if g >= 2 and not glitchOn then
                glitchOn = true
                S.mainRoot.Visible = false
                S.glitchLayer.Visible = true
            end
            if glitchOn and math.floor(g) ~= lastG then
                lastG = math.floor(g)
                scramble(strips, rng)
            end
            S.fade.BackgroundTransparency = interp(EXIT_BRIGHT, g)
            if g >= 11 and not finished then
                finished = true
                S.stage.Visible = false
                S.fade.BackgroundTransparency = 0
                TweenService:Create(S.fade, TweenInfo.new(0.25), { BackgroundTransparency = 1 }):Play()
                TweenService:Create(S.root, TweenInfo.new(0.25), { BackgroundTransparency = 1 }):Play()
                task.delay(0.35, cleanup)
            end
        elseif fr >= 84 then
            local ph = (fr - 84) % 52              -- the shine repeats while loading
            if ph < 17 then
                applyShine(S.comp, interp(SHINE_BRIGHT, ph), interp(SHINE_BAND, ph))
                lastShine = true
            elseif lastShine then
                clearShine(S.comp)
                lastShine = false
            end
        end
    end)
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

    S.gui = make("ScreenGui", { Name = "PryvexPreLoader", ResetOnSpawn = false,
        IgnoreGuiInset = true, DisplayOrder = 100000,
        ZIndexBehavior = Enum.ZIndexBehavior.Sibling }, nil)
    S.root = make("Frame", { Name = "Root", Size = UDim2.fromScale(1, 1), BackgroundColor3 = BLACK,
        BackgroundTransparency = 1, BorderSizePixel = 0, ZIndex = 1 }, S.gui)

    S.stage = make("Frame", { Name = "Stage", AnchorPoint = Vector2.new(0.5, 0.5),
        Position = UDim2.fromScale(0.5, 0.5), Size = UDim2.fromOffset(SW, SH),
        BackgroundTransparency = 1, ZIndex = 2 }, S.root)
    local uiScale = make("UIScale", {}, S.stage)
    local function fit()
        local a = S.root.AbsoluteSize
        uiScale.Scale = math.max(0.1, math.min(a.X / SW, a.Y / SH))
    end
    S.root:GetPropertyChangedSignal("AbsoluteSize"):Connect(fit)

    S.mainRoot = make("Frame", { Size = UDim2.fromScale(1, 1), BackgroundTransparency = 1, ZIndex = 1 }, S.stage)
    S.comp = buildComp(S.mainRoot, false)
    S.glitchLayer = make("Frame", { Size = UDim2.fromScale(1, 1), BackgroundTransparency = 1,
        Visible = false, ZIndex = 2 }, S.stage)

    if SHOW_STATUS then
        S.status = make("TextLabel", { AnchorPoint = Vector2.new(0.5, 0.5),
            Position = UDim2.fromOffset(SW / 2, 504), Size = UDim2.fromOffset(700, 20),
            BackgroundTransparency = 1, Font = Enum.Font.GothamMedium, Text = "",
            TextColor3 = gray(170), TextSize = 15, ZIndex = 10 }, S.stage)
        local track = make("Frame", { AnchorPoint = Vector2.new(0.5, 0.5),
            Position = UDim2.fromOffset(SW / 2, 521), Size = UDim2.fromOffset(320, 2),
            BackgroundColor3 = gray(36), BorderSizePixel = 0, ZIndex = 10 }, S.stage)
        S.fill = make("Frame", { Size = UDim2.fromScale(0, 1), BackgroundColor3 = WHITE,
            BorderSizePixel = 0, ZIndex = 11 }, track)
        S.detail = make("TextLabel", { AnchorPoint = Vector2.new(0.5, 0.5),
            Position = UDim2.fromOffset(SW / 2, 535), Size = UDim2.fromOffset(700, 16),
            BackgroundTransparency = 1, Font = Enum.Font.Gotham, Text = "",
            TextColor3 = gray(100), TextSize = 12, ZIndex = 10 }, S.stage)
    end

    S.fade = make("Frame", { Size = UDim2.fromScale(1, 1), BackgroundColor3 = BLACK,
        BackgroundTransparency = 1, BorderSizePixel = 0, ZIndex = 50 }, S.root)

    S.gui.Parent = parent
    fit()
    S.t0 = os.clock()
    TweenService:Create(S.root, TweenInfo.new(0.15), { BackgroundTransparency = 0 }):Play()
    startLoop()
end

local function setProgress(percent, status, detail)
    S.target = math.clamp(tonumber(percent) or 0, 0, 100)
    if S.status then S.status.Text = string.upper(status or "") end
    if S.detail then S.detail.Text = detail or "" end
end

-- Waits until the intro has played, then plays the glitch-out and removes the UI.
local function closePreloader()
    if not S.gui or S.closing then return end
    S.closing = true
    while S.gui and os.clock() - S.t0 < MIN_EXIT_FRAME * FRAME_T do task.wait(0.05) end
    if not S.gui then return end
    S.exitAt = os.clock()
    local deadline = S.exitAt + 11 * FRAME_T + 0.45
    while S.gui and os.clock() < deadline do task.wait(0.05) end
    cleanup()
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
   env.DeviceId = deviceId
end
