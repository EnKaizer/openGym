// Side-effect stylesheet imports (import './X.css'), which Vite bundles. tsconfig lists no
// ambient types ("types": []), so the .tsx files that import one need this to typecheck.
declare module '*.css'
