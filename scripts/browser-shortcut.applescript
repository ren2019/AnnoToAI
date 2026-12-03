on run argv
  set browserPID to item 1 of argv as integer
  tell application "System Events"
    set chromeProcess to first application process whose unix id is browserPID
    set frontmost of chromeProcess to true
    delay 0.25
    tell chromeProcess to key code 46 using {option down, shift down}
  end tell
end run
