#!/bin/zsh
# A shell function that has the name of the program it means to start, calls itself instead, and
# starts one more program each time round. Harmless here: the program is sleep, and the function
# gives up after 1500 rounds, so that a test that fails to stop it ends all the same.
FUNCNEST=2000
integer ROUNDS=0
encode() {
  (( ++ROUNDS > 1500 )) && return
  /bin/sleep 25 &
  encode "$@"
}
encode in.mov out.mp4
wait
