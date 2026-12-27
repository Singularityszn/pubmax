#!/bin/sh
# One `next build` at a time on a shared Mac. Two or more at once can use up its memory.
# The build process itself holds the lock (descriptor 9), so the kernel frees it on any exit.
if [ -z "$CI$VERCEL" ] && [ -x /usr/bin/lockf ]; then
  exec 9>>"/tmp/pubmax-next-build-$(id -u).lock"
  if ! /usr/bin/lockf -s -t 0 9; then
    echo "[build] Another PubMax build is running. This one starts when it ends."
    /usr/bin/lockf 9 || exit 1
  fi
fi
# CI restores the build cache of main to .next/cache. A browser job builds into
# another directory, so its build takes the cache along.
if [ -n "$CI" ] && [ -n "$NEXT_DIST_DIR" ] && [ -d .next/cache ] && [ ! -e "$NEXT_DIST_DIR/cache" ]; then
  mkdir -p "$NEXT_DIST_DIR" && mv .next/cache "$NEXT_DIST_DIR/cache"
fi
exec next build "$@"
