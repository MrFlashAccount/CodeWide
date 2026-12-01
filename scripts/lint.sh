#!/bin/sh
# Report independent checks even when an earlier analyzer finds errors.
status=0
pnpm lint:format || status=1
pnpm lint:source || status=1
pnpm lint:structure || status=1
exit "$status"
