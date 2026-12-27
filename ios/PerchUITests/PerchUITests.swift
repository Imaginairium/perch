import XCTest

/// Walks through the app against a real Perch server on this Mac. ios/test.sh starts it and checks the server afterwards.
final class PerchUITests: XCTestCase {
    private let app = XCUIApplication()
    private let springboard = XCUIApplication(bundleIdentifier: "com.apple.springboard")
    private func shot(_ name: String) {
        try? XCUIScreen.main.screenshot().pngRepresentation.write(to: URL(fileURLWithPath: "/tmp/perch-shots/\(name).png"))
    }
    private func need(_ e: XCUIElement, _ seconds: TimeInterval = 15, _ line: UInt = #line) {
        if !e.waitForExistence(timeout: seconds) { shot("problem-line-\(line)"); XCTFail("Missing: \(e)", line: line) }
    }
    /// When a question from iOS is in the way of a tap, XCTest would answer it by itself, and with "Don't Allow".
    override func setUp() {
        addUIInterruptionMonitor(withDescription: "Questions from iOS") { alert in
            for l in ["Allow Full Access", "Not Now", "Allow"] { let b = alert.buttons[l].firstMatch; if b.exists { b.tap(); return true } }
            return false
        }
    }
    /// Answers a question from iOS itself, if it comes.
    private func answer(_ labels: String..., seconds: Double = 8) {
        let end = Date().addingTimeInterval(seconds)
        while Date() < end {
            for l in labels { for a in [springboard, app] { let b = a.buttons[l].firstMatch; if b.exists, b.isHittable { b.tap(); return } } }
            usleep(300_000)
        }
    }

    private func tab(_ name: String) {
        for _ in 0..<5 {
            answer("Not Now", seconds: 1) // iOS offers to save the password, whenever it likes
            app.tabBars.buttons[name].tap()
            sleep(1)
            if app.tabBars.buttons[name].isSelected { return }
        }
    }

    func testEverything() throws {
        continueAfterFailure = true // so one run shows everything that is wrong
        app.launch()
        need(app.textFields["address"], 30)
        shot("01-sign-in")
        app.textFields["address"].tap()
        app.textFields["address"].typeText("localhost:3400")
        app.secureTextFields["password"].tap()
        app.secureTextFields["password"].typeText("wrong password\n")
        need(app.staticTexts["That password isn't right"])
        app.secureTextFields["password"].tap()
        app.secureTextFields["password"].press(forDuration: 1.2)
        if app.menuItems["Select All"].waitForExistence(timeout: 2) { app.menuItems["Select All"].tap() }
        app.secureTextFields["password"].typeText("just for testing\n")
        // iOS may ask to save the password before, during or after this, and on a busy Mac either question can take a while.
        let end = Date().addingTimeInterval(150)
        while !app.buttons["photo"].firstMatch.exists, Date() < end {
            answer("Not Now", "Allow Full Access", seconds: 2)
            let ask = app.buttons["Allow access to photos"]
            if ask.exists, ask.isHittable { ask.tap() }
        }
        need(app.buttons["photo"].firstMatch, 30)
        answer("Not Now", seconds: 5)
        shot("02-photos-before")

        tab("Backup")
        need(app.staticTexts["Backup is off"])
        let toggle = app.switches["backup"].firstMatch
        toggle.switches.firstMatch.exists ? toggle.switches.firstMatch.tap() : toggle.tap()
        usleep(1_500_000)
        shot("03-backing-up")
        need(app.staticTexts["Everything is backed up"], 240)
        XCTAssertFalse(app.staticTexts.containing(NSPredicate(format: "label CONTAINS \"couldn't be backed up\"")).firstMatch.exists)
        shot("04-backed-up")

        tab("Photos")
        need(app.buttons.matching(NSPredicate(format: "label ENDSWITH ', backed up'")).firstMatch, 20)
        sleep(1)
        shot("05-photos-after")
        app.buttons.matching(identifier: "photo").element(boundBy: 1).tap()
        need(app.buttons["Copy link"])
        sleep(2)
        shot("06-viewer")
        app.swipeLeft()
        sleep(1)
        app.buttons["Copy link"].tap()
        need(app.staticTexts["Link copied"], 40)
        shot("07-link")
        app.buttons["Info"].tap()
        app.swipeUp()
        need(app.staticTexts["Shared with a link"])
        shot("08-info")
        for _ in 0..<4 where app.navigationBars["Info"].exists { app.swipeDown(velocity: .fast); sleep(1) }
        app.buttons["Close"].tap()

        app.buttons["Months"].tap()
        sleep(1)
        shot("15-months")
        let august = app.descendants(matching: .any).matching(NSPredicate(format: "label BEGINSWITH 'August 2012'")).firstMatch // the simulator's own waterfall
        if august.waitForExistence(timeout: 20) { august.tap() } else {
            XCTFail("No month covers, only: \(app.descendants(matching: .any).allElementsBoundByIndex.map(\.label).filter { !$0.isEmpty }.prefix(60))")
            app.buttons["All"].tap()
            app.swipeUp()
        }
        let old = app.buttons.matching(NSPredicate(format: "label CONTAINS 'August' AND label CONTAINS '2012' AND identifier == 'photo'")).firstMatch
        need(old)
        sleep(1)
        shot("15-month-opened")
        old.tap()
        need(app.buttons["Copy link"])
        sleep(3)
        shot("15-viewer")
        app.buttons["Close"].tap()
        tab("Collections")
        let videos = app.buttons.matching(NSPredicate(format: "label CONTAINS 'Videos'")).firstMatch
        need(videos)
        shot("16-collections")
        videos.tap()
        need(app.buttons["photo"].firstMatch)
        app.navigationBars.buttons.firstMatch.tap()

        tab("Backup")
        app.buttons["Settings"].tap()
        need(app.buttons["Dark"])
        app.buttons["Dark"].tap()
        sleep(1)
        shot("17-settings-dark")
        let about = app.buttons.matching(NSPredicate(format: "label CONTAINS 'About Perch'")).firstMatch
        about.tap()
        if !app.staticTexts["Imaginairium/perch"].waitForExistence(timeout: 8), about.exists { about.tap() } // a slow Mac may still be fading to dark
        need(app.staticTexts["Imaginairium/perch"])
        shot("18-about-dark")
        app.navigationBars.buttons.firstMatch.tap()
        app.buttons["Done"].tap()
        sleep(1)
        shot("19-backup-dark")
        app.terminate()
        app.launch() // the choice is kept
        need(app.buttons["photo"].firstMatch, 30)
        sleep(1)
        shot("20-photos-dark")
        tab("Backup")
        app.buttons["Settings"].tap()
        app.buttons["Automatic"].tap()
        app.buttons["Done"].tap()

        tab("Files")
        need(app.navigationBars["Files"])
        sleep(2)
        let fromPC = app.staticTexts["from-the-pc"], ours = app.staticTexts["big"]
        need(ours)
        XCTAssertFalse(fromPC.exists)
        shot("09-files")
        app.segmentedControls.buttons["PC"].tap()
        need(fromPC)
        XCTAssertFalse(ours.exists)
        shot("09-files-pc")
        app.segmentedControls.buttons["Everything"].tap()
        need(fromPC)
        need(ours)
        shot("09-files-everything")
        app.buttons["Select"].tap()
        app.buttons.matching(identifier: "file").element(boundBy: 0).tap()
        app.buttons.matching(identifier: "file").element(boundBy: 1).tap()
        need(app.staticTexts["2 selected"])
        shot("09-files-selected")
        app.buttons["Copy links"].tap()
        need(app.staticTexts["2 links copied"], 40)
        need(app.tabBars.buttons["Backup"])
        app.buttons.matching(identifier: "file").element(boundBy: 0).press(forDuration: 1.5)
        need(app.buttons["Delete…"])
        sleep(1)
        shot("09-files-peek")
        app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.04)).tap()
        sleep(1)

        tab("Backup")
        let free = app.buttons["Free up space on this iPhone"].firstMatch
        if !free.waitForExistence(timeout: 3) || !free.isHittable { app.swipeUp() }
        free.tap()
        need(app.staticTexts.matching(NSPredicate(format: "label CONTAINS 'can go'")).firstMatch, 30)
        shot("10-free-up")
        let remove = app.buttons["Remove from this iPhone"].firstMatch
        if !remove.isHittable { app.swipeUp() }
        remove.tap()
        sleep(3)
        shot("11-ios-asks")
        answer("Delete", seconds: 40)
        need(app.staticTexts["Freed once you empty Recently Deleted in the Photos app"], 20)

        app.navigationBars.buttons.firstMatch.tap()
        tab("Photos")
        let cloud = app.buttons.matching(NSPredicate(format: "label ENDSWITH 'only in Perch'")).firstMatch
        need(cloud, 20)
        sleep(2)
        shot("12-only-in-perch")
        for _ in 0..<4 where !cloud.isHittable { app.swipeUp(); sleep(1) } // they are the oldest, below what fits on screen
        cloud.tap()
        need(app.buttons["Copy link"])
        sleep(3)
        shot("13-from-the-server")
        app.buttons["Close"].tap()

        // Now only iOS may send: the app gets a new photo, is left, and the photo should arrive while it is away.
        app.terminate()
        app.launchArguments = ["-onlyBySystem", "YES"]
        app.launch()
        need(app.buttons["photo"].firstMatch, 30)
        FileManager.default.createFile(atPath: "/tmp/perch-shots/add-one", contents: nil)
        need(app.buttons.matching(NSPredicate(format: "label ENDSWITH 'not backed up'")).firstMatch, 150)
        XCUIDevice.shared.press(.home)
        sleep(40)
        FileManager.default.createFile(atPath: "/tmp/perch-shots/still-away", contents: nil)
        sleep(5)
        app.activate()
        need(app.buttons["photo"].firstMatch)
        need(app.buttons.matching(NSPredicate(format: "label ENDSWITH ', backed up'")).firstMatch, 30)
        shot("14-end")
    }

    /// Run after the server got 20,000 photos: does the app stay quick?
    func testManyPhotos() throws {
        let photo = app.buttons["photo"].firstMatch
        let before = Date()
        app.launch()
        need(photo, 30)
        let few = Date().timeIntervalSince(before) // starting with a handful of photos, on this Mac
        let calm = Date()
        for _ in 0..<4 { app.swipeUp(velocity: .fast) }
        let swipe = Date().timeIntervalSince(calm) / 4 // most of this is the test waiting, and some Macs are twice as slow
        tab("Backup")
        sleep(5)
        need(app.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS '20,0' OR value CONTAINS '20,0'")).firstMatch, 90) // all of them have been listed
        sleep(5) // the list is kept for next time
        app.terminate()

        let start = Date()
        app.launch()
        need(photo, 30)
        let ready = Date().timeIntervalSince(start)
        shot("24-many")
        let scroll = Date()
        for _ in 0..<12 { app.swipeUp(velocity: .fast) }
        let scrolled = Date().timeIntervalSince(scroll)
        shot("21-many-scrolled")
        need(photo)
        let onScreen = app.buttons.matching(identifier: "photo").allElementsBoundByIndex.first { $0.isHittable && $0.frame.minY > 200 } // some that scrolled away are still listed
        let open = Date()
        try XCTUnwrap(onScreen).tap()
        need(app.buttons["Copy link"])
        let opened = Date().timeIntervalSince(open)
        shot("22-many-viewer")
        try? "20,000 photos: shown after \(few) s before and \(ready) s, 12 swipes in \(scrolled) s against \(swipe) s each before, opened in \(opened) s".write(toFile: "/tmp/perch-shots/many.txt", atomically: true, encoding: .utf8)
        XCTAssertLessThan(ready, 60) // mostly the test waiting for the simulator; ios/test.sh checks the app's own time
        XCTAssertLessThan(scrolled, 12 * swipe * 1.5 + 5)
        XCTAssertLessThan(opened, 8)
        app.buttons["Close"].tap()
        need(photo)
        let together = Date()
        tab("Files")
        app.segmentedControls.buttons["Everything"].tap()
        need(app.staticTexts["from-the-pc"])
        XCTAssertLessThan(Date().timeIntervalSince(together), 15)
        for _ in 0..<4 { app.swipeUp(velocity: .fast) }
        shot("23-many-files")
    }
}
