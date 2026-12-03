on run argv
  set browserPID to item 1 of argv as integer
  set extensionPath to item 2 of argv
  tell application "System Events"
    set chromeProcess to first application process whose unix id is browserPID
    set frontmost of chromeProcess to true
    tell chromeProcess
      keystroke "g" using {command down, shift down}
      delay 0.35
      keystroke extensionPath
      key code 36
      delay 0.5
      key code 36
    end tell
  end tell
end run
