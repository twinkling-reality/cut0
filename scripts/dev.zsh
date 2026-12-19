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

# One whose start reads a long log has the port already and says there how far it is: it is not up yet.
still() { grep -q "^{\"pid\":$1,.*\"state\":\"starting\"" $DATA/running.json 2>/dev/null }
pids() {
  for pid in $(lsof -t -nP -iTCP:$PORT -sTCP:LISTEN 2>/dev/null); do
    ps -o command= -p $pid | grep -q 'cut0.mjs serve' && ! still $pid && print $pid
  done
}

# The process the data folder's own note names (src/folder-lock.mjs).
noted() { sed -n 's/^{"pid":\([0-9]*\),.*/\1/p' $DATA/running.json 2>/dev/null }

# One that is still starting on this data folder for this port.
starting() {
  local pid=$(noted)
  [[ -n $pid && -z $(pids) ]] && ps -o command= -p $pid | grep -q "cut0.mjs serve --port $PORT " && print $pid
}

# What process $1 is at and how far, as it says in that note (src/start-progress.mjs), and whether it
# says there that it is up. A note another process left says nothing of this one.
doing() { sed -n "s/^{\"pid\":$1,.*\"doing\":\"\([^\"]*\)\".*/\1/p" $DATA/running.json 2>/dev/null }
is_up() { grep -q "^{\"pid\":$1,.*\"state\":\"up\"" $DATA/running.json 2>/dev/null }

# What this start has written to the log, and nothing from before it.
fresh() { tail -c +$((FROM + 1)) $LOG 2>/dev/null }

# How to open the board: the link itself only on a terminal, and never in the log.
open_it() {
  local link=
  [[ -t 1 ]] && link=$(node $REPO/bin/cut0.mjs board-link --data $DATA $KEYS 2>/dev/null)
  if [[ -n $link ]]; then
    print "Open the board in your browser with this link, which works once:"
    print "  $link"
  else
    print "node bin/cut0.mjs board-link prints the one-time link that opens the board"
  fi
}

case $1 in
  start)
    shift
    KEYS=()
    for ((i = 1; i <= $#; i++)); do
      [[ ${@[i]} == --keys ]] && KEYS=(--keys ${@[i + 1]})
      [[ ${@[i]} == --keys=* ]] && KEYS=(--keys ${${@[i]}#--keys=})
    done
    if [[ -n $(pids) ]]; then
      ON=${"$(ps -o command= -p $(pids))"/ --data=/ --data }
      if [[ $(noted) != $(pids) && $ON == *" --data "* && $ON != *" --data $DATA"(| *) && $ON != *" --data ${DATA:A}"(| *) ]]; then
        print "port $PORT has a cut0 on another data folder already. Start this one on another port: CUT0_PORT=$((PORT + 1)) zsh scripts/dev.zsh start"; exit 1
      fi
      print "already up on http://localhost:$PORT"
      open_it; exit 0
    fi
    if [[ -z $(starting) ]] && lsof -t -nP -iTCP:$PORT -sTCP:LISTEN >/dev/null 2>&1; then
      print "port $PORT is taken by another program. Stop it, or start cut0 on another port: CUT0_PORT=$((PORT + 1)) zsh scripts/dev.zsh start"; exit 1
    fi
    if ! { mkdir -p $DATA && chmod 700 $DATA } 2>/dev/null; then print "cut0 cannot make its data folder at $DATA. Name one you can write to: CUT0_DATA=<folder> zsh scripts/dev.zsh start"; exit 1; fi
    FROM=$(stat -f %z $LOG 2>/dev/null || print 0)
    STARTED=$(starting)
    if [[ -n $STARTED ]]; then
      print "cut0 is starting already (pid $STARTED). This waits for it."
    else
      nohup nice -n 10 node $REPO/bin/cut0.mjs serve --port $PORT --data $DATA "$@" >> $LOG 2>&1 &
      STARTED=$!
      disown
    fi
    # It is waited for as long as it goes on, which a first start after an update can do for a while. It
    # goes on when what it says changes, or the time the processor gave it.
    WAS= TOLD= SAID=0 STILL=$SECONDS
    while true; do
      if fresh | grep -q ' open the board: ' || is_up $STARTED; then print "up on http://localhost:$PORT (data in $DATA)"; open_it; exit 0; fi
      if ! kill -0 $STARTED 2>/dev/null; then WHY=$(fresh | grep -v '^ *at ' | grep . | tail -1); print "cut0 did not start. ${WHY#cut0 did not start. }"; print "its log is $LOG"; exit 1; fi
      DOING=$(doing $STARTED)
      NOW="$DOING $(ps -o time= -p $STARTED 2>/dev/null)"
      if [[ $NOW != $WAS ]]; then WAS=$NOW; STILL=$SECONDS; fi
      if (( SECONDS - STILL >= 60 )); then
        print "cut0 is still starting (pid $STARTED), and has not gone on for a minute: something may hold its disk or its files. It is left to go on. zsh scripts/dev.zsh status says when it is up, and $LOG what it does"; exit 1
      fi
      if [[ -n $DOING && $DOING != $TOLD ]] && [[ -z $TOLD || $((SECONDS - SAID)) -ge 5 ]]; then
        [[ -z $TOLD ]] && print "cut0 reads its log before it opens the board. This waits for it."
        print "  $DOING"; TOLD=$DOING; SAID=$SECONDS
      fi
      sleep 0.1
    done ;;
  stop)
    # Its port goes first and its database last, so the process is what is waited for.
    ON=($(pids) $(starting))
    for pid in $ON; do kill $pid; done
    for i in {1..300}; do
      for pid in $ON; do kill -0 $pid 2>/dev/null || ON=(${ON:#$pid}); done
      (( $#ON )) || { print "stopped"; exit 0 }
      sleep 0.1
    done
    print "cut0 is still stopping (pid $ON). Run this again in a moment"; exit 1 ;;
  status)
    if [[ -n $(pids) ]]; then print "up on http://localhost:$PORT (pid $(pids))"; elif ON=$(starting); [[ -n $ON ]]; then print "starting (pid $ON). ${"$(doing $ON)":-$LOG says what it does}"; else print "down"; fi ;;
  *)
    print "usage: zsh scripts/dev.zsh start [--footage <dir>]... | stop | status"; exit 1 ;;
esac
