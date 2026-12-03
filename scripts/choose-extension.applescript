on run argv
  set browserPID to item 1 of argv as integer
  set extensionPath to item 2 of argv
  tell application "System Events"
    set chromeProcess to first application process whose unix id is browserPID
    set frontmost of chromeProcess to true
    tell chromeProcess
      repeat 20 times
        if (count of sheets of window 1) > 0 then exit repeat
        delay 0.15
      end repeat
      delay 0.4
      key code 5 using {command down, shift down}
      repeat 20 times
        try
          set folderField to value of attribute "AXFocusedUIElement"
          if (role of folderField) is "AXTextField" then exit repeat
        end try
        delay 0.15
      end repeat
      if (role of folderField) is not "AXTextField" then error "Go to Folder field did not open"
      set value of attribute "AXValue" of folderField to extensionPath
      delay 0.6
      key code 36
      delay 0.6
      key code 36
    end tell
  end tell
end run
