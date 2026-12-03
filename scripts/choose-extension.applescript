on run argv
  set browserPID to item 1 of argv as integer
  set extensionPath to item 2 of argv
  tell application "System Events"
    set chromeProcess to first application process whose unix id is browserPID
    set frontmost of chromeProcess to true
    delay 0.5
    tell chromeProcess
      key code 5 using {command down, shift down}
      delay 0.8
      set f to value of attribute "AXFocusedUIElement"
      set r to role of f
      try
        if r is in {"AXTextField", "AXComboBox"} then
          set value of attribute "AXValue" of f to extensionPath
        else
          keystroke extensionPath
        end if
      on error msg
        log msg
      end try
      delay 0.8
      key code 36
      delay 0.7
      key code 36

    end tell
  end tell
end run
