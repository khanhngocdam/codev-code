# CoDev Code VS Code Extension

A Visual Studio Code extension that integrates [CoDev Code](https://github.com/quickbeard/codev-code) (the `codev` CLI) directly into your development workflow.

## Prerequisites

This extension requires the `codev` CLI to be installed on your system: `npm install -g codev-code`.

## Features

- **Quick Launch**: Use `Cmd+Esc` (Mac) or `Ctrl+Esc` (Windows/Linux) to open CoDev Code in a split terminal view, or focus an existing terminal session if one is already running.
- **New Session**: Use `Cmd+Shift+Esc` (Mac) or `Ctrl+Shift+Esc` (Windows/Linux) to start a new CoDev Code terminal session, even if one is already open. You can also click the CoDev Code button in the UI.
- **Context Awareness**: Automatically share your current selection or tab with CoDev Code.
- **File Reference Shortcuts**: Use `Cmd+Option+K` (Mac) or `Alt+Ctrl+K` (Linux/Windows) to insert file references. For example, `@File#L37-42`.
