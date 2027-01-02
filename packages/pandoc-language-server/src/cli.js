#!/usr/bin/env node
// pandoc-language-server [--stdio | --node-ipc | --socket=PORT | --pipe=NAME]
// pandoc-language-server --version
//
// An editor starts it, and speaks to it over standard input and output unless it
// asks for another way. Exits 2 on a usage error.

import { createConnection, ProposedFeatures } from 'vscode-languageserver/node';
import manifest from '../package.json' with { type: 'json' };
import { parse, UsageError } from './cli/args.js';
import { serve } from './server.js';

try {
  const asked = parse(process.argv.slice(2));
  if (asked.version) {
    console.log(`pandoc-language-server ${manifest.version}`);
  } else {
    // Where the library reads the transport.
    process.argv.push(...asked.transport);
    serve(createConnection(ProposedFeatures.all));
  }
} catch (e) {
  if (!(e instanceof UsageError)) throw e;
  console.error(`pandoc-language-server: ${e.message}`);
  // The library may keep a process going that serves nothing.
  process.exit(2);
}
