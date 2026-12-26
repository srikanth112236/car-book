const { getDefaultConfig } = require('expo/metro-config');
const path = require('path');

const projectRoot = __dirname;
const workspaceRoot = path.resolve(projectRoot, '..');
const sharedDir = path.resolve(workspaceRoot, 'wheelhouse-shared');

const config = getDefaultConfig(projectRoot);
config.watchFolders = [sharedDir];
config.resolver.nodeModulesPaths = [
  path.resolve(projectRoot, 'node_modules'),
];

module.exports = config;
