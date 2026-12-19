#!/bin/zsh
# Start, stop or check the dev daemon: port 4756, data in ../cut0-data next to this repository,
# log in that folder's daemon.log. Extra arguments to start go to `cut0 serve` (e.g. --footage <dir>).
# In a terminal, start also prints the one-time link that opens the board; into a file or a pipe it
# never does, since that link signs in as the owner.
# Usage: zsh scripts/dev.zsh start [--footage <dir>]... | stop | status
REPO=${0:A:h:h}
PORT=${CUT0_PORT:-4756}
DATA=${CUT0_DATA:-${REPO:h}/cut0-data}
LOG=$DATA/daemon.log
umask 077

pids() {
  for pid in $(lsof -t -nP -iTCP:$PORT -sTCP:LISTEN 2>/dev/null); do
    ps -o command= -p $pid | grep -q 'cut0.mjs serve' && print $pid
  done
}

# What this start has written to the log, and nothing from before it.
fresh() { tail -c +$((FROM + 1)) $LOG 2>/dev/null }

open_it() {
  if [[ -t 1 && -n $1 ]]; then
    print "Open the board in your browser with this link, which works once:"
    print "  $1"
  else
    print "node bin/cut0.mjs board-link prints the one-time link that opens the board"
  fi
}

case $1 in
  start)
    if [[ -n $(pids) ]]; then
      ON=$(ps -o command= -p $(pids))
      if [[ $ON == *" --data "* && $ON != *" --data $DATA"* && $ON != *" --data ${DATA:A}"* ]]; then
        print "port $PORT has a cut0 on another data folder already. Start this one on another port: CUT0_PORT=$((PORT + 1)) zsh scripts/dev.zsh start"; exit 1
      fi
      print "already up on http://localhost:$PORT"
      LINK=
      if [[ -t 1 ]]; then LINK=$(node $REPO/bin/cut0.mjs board-link --data $DATA 2>/dev/null); fi
      open_it $LINK; exit 0
    fi
    if lsof -t -nP -iTCP:$PORT -sTCP:LISTEN >/dev/null 2>&1; then
      print "port $PORT is taken by another program. Stop it, or start cut0 on another port: CUT0_PORT=$((PORT + 1)) zsh scripts/dev.zsh start"; exit 1
    fi
    if ! { mkdir -p $DATA && chmod 700 $DATA } 2>/dev/null; then print "cut0 cannot make its data folder at $DATA. Name one you can write to: CUT0_DATA=<folder> zsh scripts/dev.zsh start"; exit 1; fi
    shift
    FROM=$(stat -f %z $LOG 2>/dev/null || print 0)
    nohup nice -n 10 node $REPO/bin/cut0.mjs serve --port $PORT --data $DATA "$@" >> $LOG 2>&1 &
    STARTED=$!
    disown
    for i in {1..100}; do
      LINK=$(fresh | sed -n 's/.*open the board (this link works once): //p' | tail -1)
      if [[ -n $LINK ]]; then print "up on http://localhost:$PORT (data in $DATA)"; open_it $LINK; exit 0; fi
      if ! kill -0 $STARTED 2>/dev/null; then WHY=$(fresh | grep -v '^ *at ' | grep . | tail -1); print "cut0 did not start. ${WHY#cut0 did not start. }"; print "its log is $LOG"; exit 1; fi
      sleep 0.1
    done
    print "cut0 is still starting: it checks its whole log after an unclean stop. zsh scripts/dev.zsh status says when it is up, and $LOG what it does"; exit 1 ;;
  stop)
    for pid in $(pids); do kill $pid; done
    for i in {1..100}; do [[ -z $(pids) ]] && { print "stopped"; exit 0 }; sleep 0.1; done
    print "still running"; exit 1 ;;
  status)
    if [[ -n $(pids) ]]; then print "up on http://localhost:$PORT (pid $(pids))"; else print "down"; fi ;;
  *)
    print "usage: zsh scripts/dev.zsh start [--footage <dir>]... | stop | status"; exit 1 ;;
esac
