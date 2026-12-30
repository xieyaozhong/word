import XCTest

/// 在 iOS 模擬器裡用真的 Safari 操作網頁版，再裝到主畫面打開。每一步都拍照，錯了也繼續，最後一起看。
/// 網頁裡的按鈕看 state.json（probe.js 送出來的位置），系統的畫面才用輔助使用去找。
final class Try: XCTestCase {
    let env = ProcessInfo.processInfo.environment
    lazy var out = env["OUT"] ?? "/tmp/shots"
    lazy var site = env["SITE"] ?? "http://localhost:8811/word/"
    let safari = XCUIApplication(bundleIdentifier: "com.apple.mobilesafari")
    let home = XCUIApplication(bundleIdentifier: "com.apple.springboard")
    let web = XCUIApplication(bundleIdentifier: "com.apple.webapp")
    var app: XCUIApplication!
    var count = 0
    var origin = CGPoint.zero
    var screen = CGSize.zero
    let began = Date()

    override func setUp() { continueAfterFailure = true }

    // MARK: 紀錄

    func note(_ text: String) {
        print("【文房】", text)
        let line = "\(Int(Date().timeIntervalSince(began)))s \(text)\n"
        let url = URL(fileURLWithPath: "\(out)/notes.txt")
        if let file = try? FileHandle(forWritingTo: url) { file.seekToEndOfFile(); file.write(line.data(using: .utf8)!); try? file.close() }
        else { try? line.write(to: url, atomically: true, encoding: .utf8) }
    }
    /// 請外面的 run.sh 用 simctl 拍照：測試自己拍，機器慢的時候會整個中斷
    func shot(_ name: String) {
        count += 1
        let file = "\(out)/shoot"
        try? "\(String(format: "%02d", count))-\(name)".write(toFile: file, atomically: true, encoding: .utf8)
        let start = Date()
        while FileManager.default.fileExists(atPath: file) && Date().timeIntervalSince(start) < 60 { Thread.sleep(forTimeInterval: 0.1) }
    }
    func tree(_ app: XCUIApplication, _ name: String) { try? app.debugDescription.write(toFile: "\(out)/\(name).txt", atomically: true, encoding: .utf8) }
    func wait(_ seconds: Double) { Thread.sleep(forTimeInterval: seconds) }

    // MARK: 網頁

    func state() -> [String: Any] {
        guard let data = FileManager.default.contents(atPath: "\(out)/state.json"), let all = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return [:] }
        return all
    }
    func number(_ key: String) -> Double { (state()[key] as? NSNumber)?.doubleValue ?? 0 }
    func point(_ x: Double, _ y: Double) -> XCUICoordinate { home.coordinate(withNormalizedOffset: .zero).withOffset(CGVector(dx: x, dy: y)) }

    /// 點一下畫面左邊的空白，看網頁收到的位置，就知道網頁從螢幕的哪裡開始
    func calibrate(_ place: String) {
        let before = (state()["touch"] as? [NSNumber])?.last?.intValue ?? 0
        for y in [0.5, 0.55, 0.45, 0.4] {
            let x = 7.0, top = Double(screen.height) * y
            point(x, top).tap()
            for _ in 0..<20 {
                wait(0.3)
                if let touch = state()["touch"] as? [NSNumber], touch[2].intValue > 0, touch[0].doubleValue > 0, touch[2].intValue != before || place == "app" {
                    origin = CGPoint(x: x - touch[0].doubleValue, y: top - touch[1].doubleValue)
                    return note("\(place)：網頁從 \(origin) 開始，寬 \(number("width")) 高 \(number("height"))")
                }
            }
        }
        note("\(place)：網頁沒有收到點擊")
    }
    func find(_ text: String, last: Bool = false) -> CGPoint? {
        var found: CGPoint?
        for item in state()["items"] as? [[Any]] ?? [] {
            guard item.count > 4, let label = item[0] as? String, let title = item[1] as? String, let x = item[2] as? NSNumber, let y = item[3] as? NSNumber, (item[4] as? Bool) == true else { continue }
            if label.hasPrefix(text) || title.hasPrefix(text) { found = CGPoint(x: x.doubleValue, y: y.doubleValue); if !last { break } }
        }
        return found
    }
    @discardableResult func hit(_ text: String, last: Bool = false, timeout: Double = 20, after: Double = 1.5) -> Bool {
        let start = Date()
        while find(text, last: last) == nil && Date().timeIntervalSince(start) < timeout { wait(0.4) }
        for _ in 0..<8 {
            guard let spot = find(text, last: last) else { break }
            let wide = number("width"), high = number("height"), x = Double(origin.x), y = Double(origin.y)
            if spot.y < 10 || spot.y > high - 10 { // 上下捲
                let down = spot.y > 10
                point(x + wide * 0.5, y + high * (down ? 0.75 : 0.3)).press(forDuration: 0.05, thenDragTo: point(x + wide * 0.5, y + high * (down ? 0.35 : 0.7)))
            } else if spot.x < 10 || spot.x > wide - 10 { // 範本那一排可以左右捲
                let right = spot.x > 10
                point(x + wide * (right ? 0.8 : 0.2), y + spot.y).press(forDuration: 0.05, thenDragTo: point(x + wide * (right ? 0.2 : 0.8), y + spot.y))
            } else {
                point(x + spot.x, y + spot.y).tap()
                wait(after)
                return true
            }
            wait(1.5)
        }
        note("網頁上沒有「\(text)」"); shot("沒有-\(text)")
        return false
    }
    /// 點編輯畫面：比例是整個螢幕的
    func tap(_ x: Double, _ y: Double, times: Int = 1, after: Double = 1.5) {
        let spot = point(Double(screen.width) * x, Double(screen.height) * y)
        if times == 2 { spot.doubleTap() } else { spot.tap() }
        wait(after)
    }
    @discardableResult func ready(_ name: String, timeout: Double = 240) -> Bool {
        let start = Date()
        while Date().timeIntervalSince(start) < timeout && (state()["ready"] as? Bool) != true { wait(0.5) }
        let ok = (state()["ready"] as? Bool) == true
        note("\(name)：\(ok ? "開好了" : "沒開好")，\(Int(Date().timeIntervalSince(start))) 秒，檔名 \(state()["name"] ?? "")")
        wait(3)
        return ok
    }

    // MARK: 鍵盤

    func keyboard(_ name: String) -> Bool {
        let start = Date()
        while Date().timeIntervalSince(start) < 6 && number("keyboard") < 100 { wait(0.3) }
        let up = number("keyboard") >= 100
        note("\(name)：鍵盤\(up ? "有" : "沒有")跳出來（\(Int(number("keyboard")))）")
        return up
    }
    func keys() -> [String: CGRect] {
        guard let board = try? app.keyboards.firstMatch.snapshot() else { return [:] }
        var all: [String: CGRect] = [:]
        func walk(_ s: XCUIElementSnapshot) {
            for name in [s.label, s.identifier] where !name.isEmpty && all[name] == nil && s.frame.width < 300 { all[name] = s.frame }
            s.children.forEach(walk)
        }
        walk(board)
        return all
    }
    /// 用注音打字：依序按鍵，再從候選字裡選
    func type(_ letters: String, pick word: String) {
        var all = keys()
        for name in ["繼續", "Continue"] { if let f = all[name] { point(f.midX, f.midY).tap(); wait(1.5); all = keys() } } // 第一次用鍵盤的教學
        if all.isEmpty { note("找不到鍵盤"); return }
        if all["ˇ"] == nil, let third = all.first(where: { $0.key.hasPrefix("三聲") }) { all["ˇ"] = third.value }
        for letter in letters { if let f = all[String(letter)] { point(f.midX, f.midY).tap(); wait(0.15) } else { note("鍵盤上沒有 \(letter)：\(all.keys.sorted().prefix(60))") } }
        wait(1.5)
        shot("候選字-\(word)")
        all = keys()
        if let f = all[word] { point(f.midX, f.midY).tap() }
        else {
            for name in ["選定", "確認", "Return", "return", "換行", "space", "空格"] { if let f = all[name] { point(f.midX, f.midY).tap(); break } }
        }
        wait(1.5)
    }

    // MARK: 系統的畫面

    func thing(_ text: String, in app: XCUIApplication? = nil, exact: Bool = false) -> XCUIElement {
        (app ?? self.app).descendants(matching: .any).matching(NSPredicate(format: exact ? "label == %@" : "label BEGINSWITH %@", text)).firstMatch
    }
    @discardableResult func press(_ text: String, in app: XCUIApplication? = nil, exact: Bool = false, timeout: Double = 15, after: Double = 1) -> Bool {
        let item = thing(text, in: app, exact: exact)
        guard item.waitForExistence(timeout: timeout) else { note("找不到「\(text)」"); shot("找不到-\(text)"); return false }
        let f = item.frame
        point(f.midX, f.midY).tap()
        wait(after)
        return true
    }
    /// 按了分享以後，等系統的分享表出來。沒有直接出來的話，網頁會再問一次
    func shareSheet(_ name: String) -> Bool {
        func calls() -> Int { ((try? String(contentsOfFile: "\(out)/page.log", encoding: .utf8)) ?? "").components(separatedBy: " 分享 ").count }
        func dialog() -> String { (state()["dialog"] as? String ?? "").replacingOccurrences(of: "\n", with: "／") }
        let start = Date()
        while Date().timeIntervalSince(start) < 90 {
            if calls() > shared { wait(2) }
            if !dialog().isEmpty { note("\(name)：網頁再問一次：\(dialog())"); shot("\(name)-再問一次"); hit("分享", last: true, after: 2); break }
            if calls() > shared { break }
            wait(0.5)
        }
        shared = calls()
        note("\(name)：等了 \(Int(Date().timeIntervalSince(start))) 秒")
        var up = false
        for _ in 0..<10 where !up { up = thing("儲存到").waitForExistence(timeout: 2) || thing("拷貝").waitForExistence(timeout: 2) }
        wait(2)
        note("\(name)：分享表\(up ? "有" : "沒有")出來")
        shot(name); tree(app, name)
        return up
    }
    var shared = 1
    func closeShare() {
        for app in [self.app!, home] {
            for name in ["關閉", "Close", "取消"] where app.buttons[name].firstMatch.exists { let f = app.buttons[name].firstMatch.frame; point(f.midX, f.midY).tap(); wait(2); return }
        }
        tap(0.5, 0.08)
    }

    // MARK: 測試

    func edit(_ place: String) {
        guard hit("新文件") else { return }
        ready("\(place) 新文件")
        shot("\(place)-新文件")
        tap(0.4, 0.45)
        _ = keyboard("\(place) 文件點一下")
        shot("\(place)-文件鍵盤")
        type("ㄋㄧˇㄏㄠˇ", pick: "你好")
        shot("\(place)-文件打字")
        hit("分享")
        shot("\(place)-分享選單")
        hit("Word 文件", after: 1)
        if shareSheet("\(place)-分享") {
            if place == "app" { saveToFiles(place) } else { closeShare() }
        }
        shot("\(place)-分享之後")
        if place == "app" {
            XCUIDevice.shared.orientation = .landscapeLeft
            wait(4)
            shot("\(place)-橫的")
            XCUIDevice.shared.orientation = .portrait
            wait(4)
            shot("\(place)-直的")
        }
        hit("回到首頁", after: 4)
        shot("\(place)-首頁")

        if hit("新試算表") {
            ready("\(place) 新試算表")
            shot("\(place)-新試算表")
            tap(0.4, 0.4, times: 2)
            _ = keyboard("\(place) 儲存格點兩下")
            shot("\(place)-儲存格鍵盤")
            type("ㄕㄡㄖㄨˋ", pick: "收入")
            shot("\(place)-儲存格打字")
            tap(0.6, 0.5)
            shot("\(place)-點別格")
            hit("回到首頁", after: 4)
        }
        if hit("提案簡報") {
            ready("\(place) 簡報")
            shot("\(place)-簡報")
            tap(0.32, 0.47)
            if !keyboard("\(place) 簡報文字點一下") { tap(0.32, 0.49); _ = keyboard("\(place) 簡報文字再點一下") }
            shot("\(place)-簡報鍵盤")
            type("ㄊㄧˊㄢˋ", pick: "提案")
            shot("\(place)-簡報打字")
            hit("回到首頁", after: 4)
        }
        shot("\(place)-首頁檔案")
    }
    /// 分享表 → 儲存到「檔案」，再從首頁的「開啟檔案」打開它
    func saveToFiles(_ place: String) {
        for _ in 0..<3 where !(thing("儲存到檔案").exists || thing("儲存到「檔案」").exists) { point(Double(screen.width) * 0.5, Double(screen.height) * 0.8).press(forDuration: 0.05, thenDragTo: point(Double(screen.width) * 0.5, Double(screen.height) * 0.35)); wait(2) }
        shot("\(place)-分享表往下捲"); tree(app, "\(place)-分享表往下捲")
        guard press("儲存到", after: 5) else { return closeShare() }
        shot("\(place)-儲存到檔案"); tree(app, "\(place)-儲存到檔案")
        if !press("儲存", exact: true, timeout: 10, after: 4) { press("取消", timeout: 5, after: 3) }
        shot("\(place)-儲存好")
    }
    func openFromFiles(_ place: String) {
        guard hit("開啟檔案", after: 5) else { return }
        shot("\(place)-選檔案"); tree(app, "\(place)-選檔案")
        if thing("未命名文件").waitForExistence(timeout: 15) { press("未命名文件", after: 3) }
        else if press("瀏覽", timeout: 5, after: 3) { shot("\(place)-瀏覽"); tree(app, "\(place)-瀏覽"); press("未命名文件", after: 3) }
        shot("\(place)-選好了")
        if ready("\(place) 從檔案打開", timeout: 120) { shot("\(place)-從檔案打開"); printing(place); hit("回到首頁", after: 4) } else { press("取消", timeout: 4) }
    }
    /// 列印：做成 PDF，從分享表印
    func printing(_ place: String) {
        if screen.width < 600 { hit("更多"); shot("\(place)-更多") }
        guard hit("列印", after: 1) else { return }
        let start = Date()
        while Date().timeIntervalSince(start) < 120 && ((state()["dialog"] as? String) ?? "").isEmpty { wait(0.5) }
        note("\(place) 列印：\(((state()["dialog"] as? String) ?? "").replacingOccurrences(of: "\n", with: "／"))，\(Int(Date().timeIntervalSince(start))) 秒")
        shot("\(place)-列印-準備好")
        hit("列印", last: true, after: 3)
        _ = thing("儲存到").waitForExistence(timeout: 40)
        wait(3)
        shot("\(place)-列印-分享表")
        if !thing("列印", exact: true).exists { for name in ["檢視較多", "更多"] where thing(name).exists { press(name, after: 3); shot("\(place)-列印-\(name)"); break } }
        tree(app, "\(place)-列印-分享表")
        note("\(place) 分享表裡\(thing("列印", exact: true).exists ? "有" : "沒有")「列印」")
        if press("列印", exact: true, timeout: 5, after: 8) { shot("\(place)-列印-選項"); press("取消", timeout: 10, after: 3) }
        closeShare()
        shot("\(place)-列印-之後")
    }

    func install() -> Bool {
        tree(safari, "Safari-按鈕")
        var opened = false
        for name in ["ShareButton", "分享"] where !opened && safari.buttons.matching(identifier: name).firstMatch.exists && safari.buttons.matching(identifier: name).firstMatch.isHittable {
            safari.buttons.matching(identifier: name).firstMatch.tap(); opened = true
        }
        if !opened {
            for name in ["MoreMenuButton", "PageMenuButton", "更多", "更多選項"] where !opened && safari.buttons.matching(NSPredicate(format: "identifier == %@ OR label == %@", name, name)).firstMatch.exists {
                safari.buttons.matching(NSPredicate(format: "identifier == %@ OR label == %@", name, name)).firstMatch.tap(); wait(2); shot("Safari-選單"); tree(safari, "Safari-選單")
                let share = safari.buttons.matching(NSPredicate(format: "identifier == 'ShareButton' OR label == '分享'")).firstMatch
                if share.waitForExistence(timeout: 10) { share.tap(); opened = true }
            }
        }
        // 分享選單要一陣子才會長出來
        _ = thing("拷貝").waitForExistence(timeout: 60)
        wait(3)
        shot("Safari-分享選單")
        for name in ["檢視較多", "顯示較多"] where !thing("加入主畫面").exists && thing(name).exists { press(name, after: 3); shot("Safari-檢視較多") }
        if !thing("加入主畫面").exists { // 早一點的 iOS 26：最下面那排的「更多」
            let more = safari.descendants(matching: .any).matching(NSPredicate(format: "label == %@ OR label == %@", "更多", "顯示更多")).allElementsBoundByIndex.filter { $0.isHittable }
            note("分享選單裡有 \(more.count) 個「更多」")
            if let last = more.last { last.tap(); wait(3); shot("Safari-更多動作"); tree(safari, "Safari-更多動作") }
        }
        if screen.width < 600 { // iPhone 的分享選單可以往上拉；iPad 的在旁邊，拖別的地方會把它關掉
            for _ in 0..<4 where !(thing("加入主畫面").exists && thing("加入主畫面").isHittable) { point(Double(screen.width) * 0.5, Double(screen.height) * 0.85).press(forDuration: 0.05, thenDragTo: point(Double(screen.width) * 0.5, Double(screen.height) * 0.4)); wait(2) }
        } else if thing("加入主畫面").exists && !thing("加入主畫面").isHittable { thing("加入閱讀列表").swipeUp(); wait(2) }
        shot("Safari-分享選單往下捲"); tree(safari, "Safari-分享選單")
        press("加入主畫面", after: 4)
        shot("Safari-加入"); tree(safari, "Safari-加入")
        press("加入", exact: true, after: 5)
        shot("裝好")

        // 從主畫面打開
        guard openIcon() else { return false }
        app = web
        note("網頁 app 在前景：\(web.wait(for: .runningForeground, timeout: 15))")
        return true
    }
    /// 在主畫面上找「文房」，不一定在第一頁
    func openIcon() -> Bool {
        let icon = home.icons["文房"].firstMatch
        for i in 0..<7 {
            if icon.waitForExistence(timeout: 4), icon.isHittable, icon.frame.width > 10 {
                shot("主畫面")
                let f = icon.frame
                point(f.midX, f.midY).tap()
                wait(6)
                return true
            }
            if i == 0 || i == 4 { XCUIDevice.shared.press(.home) }
            else { point(Double(screen.width) * 0.85, Double(screen.height) * 0.6).press(forDuration: 0.05, thenDragTo: point(Double(screen.width) * 0.1, Double(screen.height) * 0.6)) }
            wait(2)
        }
        shot("主畫面"); note("主畫面上沒有文房"); tree(home, "主畫面")
        return false
    }

    /// 首頁放著一陣子（service worker 會被系統停掉）再開檔，看會不會卡住
    func idle(_ place: String) {
        for (i, seconds) in [2.0, 15, 40, 70, 100, 5, 130].enumerated() {
            wait(seconds)
            guard hit(i % 2 == 0 ? "新文件" : "新試算表", after: 0.5) else { continue }
            if !ready("\(place) 放 \(Int(seconds)) 秒", timeout: 45) {
                shot("\(place)-卡住-\(i)")
                tap(0.5, 0.5); _ = ready("\(place) 點一下以後", timeout: 60)
            }
            hit("回到首頁", after: 1)
        }
    }

    func testAll() {
        try? FileManager.default.createDirectory(atPath: out, withIntermediateDirectories: true)
        app = safari
        screen = home.frame.size
        note("螢幕 \(screen)")
        safari.activate()
        _ = safari.wait(for: .runningForeground, timeout: 60)
        wait(3)
        shot("Safari")
        if find("開啟檔案") == nil { note("首頁沒出現"); tree(safari, "Safari"); XCUIDevice.shared.system.open(URL(string: site)!); wait(30) }
        if let close = Optional(safari.buttons.matching(NSPredicate(format: "label == '關閉' OR identifier == 'xmark'")).firstMatch), close.exists { close.tap(); wait(1) } // Safari 自己的提示
        calibrate("Safari")
        shot("Safari-首頁")
        if !(env["IDLE"] ?? "").isEmpty {
            idle("Safari")
            if install() { calibrate("app"); idle("app") }
            return note("做完了")
        }
        if (env["SKIP_SAFARI"] ?? "").isEmpty { edit("Safari") }
        if (env["SKIP_APP"] ?? "").isEmpty, install() {
            shot("app-首頁")
            calibrate("app")
            let start = Date()
            while Date().timeIntervalSince(start) < 300 && !(state()["prepared"] as? String ?? "").contains("下載好了") { wait(1) }
            note("離線準備：\(state()["prepared"] ?? "")，\(Int(Date().timeIntervalSince(start))) 秒")
            shot("app-準備好")
            edit("app")
            openFromFiles("app")
            offline()
        }
        note("做完了")
    }

    /// 沒有網路：先讓網站不回答，再關掉重開
    func offline() {
        var request = URLRequest(url: URL(string: site + "__stop")!)
        request.httpMethod = "POST"
        let gone = expectation(description: "stop")
        URLSession.shared.dataTask(with: request) { _, _, _ in gone.fulfill() }.resume()
        _ = XCTWaiter.wait(for: [gone], timeout: 15)
        web.terminate()
        wait(2)
        XCUIDevice.shared.press(.home)
        wait(2)
        guard openIcon() else { return }
        wait(4)
        shot("離線-首頁")
        guard hit("新文件") else { return }
        ready("離線 新文件", timeout: 120)
        shot("離線-新文件")
        tap(0.4, 0.45)
        _ = keyboard("離線 文件點一下")
        type("ㄌㄧˊㄒㄧㄢˋ", pick: "離線")
        shot("離線-打字")
        hit("回到首頁", after: 4)
        shot("離線-首頁檔案")
    }
}
