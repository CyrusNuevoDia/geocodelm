#!/bin/zsh
# test/workerd.sh <package folder>: serves the package from Cloudflare's runtime and asks it for four places.
cd "${0:h}/.."
{
  print 'using Workerd = import "/workerd/workerd.capnp";'
  print 'const config :Workerd.Config = (services = [(name = "main", worker = .main)], sockets = [(name = "http", address = "127.0.0.1:8791", http = (), service = "main")]);'
  print 'const main :Workerd.Worker = (compatibilityDate = "2026-01-01", modules = ['
  print '  (name = "worker.js", esModule = embed "worker.js"),'
  print "  (name = \"index.js\", esModule = embed \"../$1/dist/index.js\"),"
  print "  (name = \"codec.wasm\", wasm = embed \"../$1/dist/codec.wasm\"),"
  for f in head.json weights.bin numbers.bin names.bin borders.bin; do print "  (name = \"$f\", data = embed \"../$1/dist/$f\"),"; done
  print ']);'
} > test/config.capnp
$(print -l ~/.bun/install/cache/@cloudflare/workerd-darwin-arm64@*/bin/workerd | tail -1) serve test/config.capnp &
server=$!
sleep 4
for at in 48.8566,2.3522 35.66,139.70 -1.2921,36.8219 0,-150; do time curl -s "http://127.0.0.1:8791/?at=$at"; print; done
ps -o rss= -p $server
kill $server
rm test/config.capnp
