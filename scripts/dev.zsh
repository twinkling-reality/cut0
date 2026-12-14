#!/bin/zsh
# Start, stop or check the dev daemon: port 4756, data in ../cut0-data next to this repository,
# log in that folder's daemon.log. Extra arguments to start go to `cut0 serve` (e.g. --footage <dir>).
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

case $1 in
  start)
    if [[ -n $(pids) ]]; then print "already up on http://localhost:$PORT"; exit 0; fi
    if lsof -t -nP -iTCP:$PORT -sTCP:LISTEN >/dev/null 2>&1; then print "port $PORT is taken by another program"; exit 1; fi
    mkdir -p $DATA
    chmod 700 $DATA
    shift
    nohup nice -n 10 node $REPO/bin/cut0.mjs serve --port $PORT --data $DATA "$@" >> $LOG 2>&1 &
    disown
    for i in {1..100}; do [[ -n $(pids) ]] && { print "up on http://localhost:$PORT (lead token in $DATA/lead.token)"; exit 0 }; sleep 0.1; done
    print "did not start; see $LOG"; exit 1 ;;
  stop)
    for pid in $(pids); do kill $pid; done
    for i in {1..100}; do [[ -z $(pids) ]] && { print "stopped"; exit 0 }; sleep 0.1; done
    print "still running"; exit 1 ;;
  status)
    if [[ -n $(pids) ]]; then print "up on http://localhost:$PORT (pid $(pids))"; else print "down"; fi ;;
  *)
    print "usage: zsh scripts/dev.zsh start [--footage <dir>]... | stop | status"; exit 1 ;;
esac
