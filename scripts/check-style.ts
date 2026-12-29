import { existsSync, readdirSync, readFileSync, type Dirent } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { SyntaxKind, type BindingName, type Node, type SourceFile } from "typescript/ast";
import {
    isArrowFunction,
    isBindingElement,
    isBindingPattern,
    isClassDeclaration,
    isEnumDeclaration,
    isFunctionDeclaration,
    isFunctionExpression,
    isGetAccessorDeclaration,
    isIdentifier,
    isImportClause,
    isImportSpecifier,
    isInterfaceDeclaration,
    isMethodDeclaration,
    isMethodSignatureDeclaration,
    isModuleDeclaration,
    isNamespaceImport,
    isParameterDeclaration,
    isPropertyAssignment,
    isPropertyDeclaration,
    isPropertySignatureDeclaration,
    isSetAccessorDeclaration,
    isTypeAliasDeclaration,
    isTypeParameterDeclaration,
    isVariableDeclaration,
} from "typescript/ast/is";
import { API } from "typescript/sync";

interface StyleIssue {
    filePath: string;
    lineNumber: number;
    ruleName: string;
    description: string;
}

const repositoryRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const sourcePaths = [path.join(repositoryRoot, "src"), path.join(repositoryRoot, "scripts")];
const typeScriptFilePaths: string[] = [];
const unsupportedJavaScriptFilePaths: string[] = [];
const styleIssues: StyleIssue[] = [];
const discouragedShortNames = new Set([
    "cfg",
    "ctx",
    "dim",
    "draw",
    "geom",
    "idx",
    "ink",
    "lite",
    "pos",
    "proj",
    "rand",
    "rgb",
    "rot",
    "tmp",
    "tri",
    "util",
    "vel",
]);

function comparePaths(firstPath: string, secondPath: string): number {
    return firstPath.localeCompare(secondPath);
}

function collectTypeScriptFiles(directoryPath: string): void {
    const entries = readdirSync(directoryPath, { withFileTypes: true });
    entries.sort(compareDirectoryEntries);

    for (const directoryEntry of entries) {
        const entryPath = path.join(directoryPath, directoryEntry.name);

        if (directoryEntry.isDirectory()) {
            collectTypeScriptFiles(entryPath);
            continue;
        }

        if (directoryEntry.isFile()) {
            if (directoryEntry.name.endsWith(".ts")) {
                typeScriptFilePaths.push(entryPath);
                continue;
            }

            if (/\.(?:c|m)?js$/i.test(directoryEntry.name)) {
                unsupportedJavaScriptFilePaths.push(entryPath);
            }
        }
    }
}

function compareDirectoryEntries(firstEntry: Dirent, secondEntry: Dirent): number {
    return firstEntry.name.localeCompare(secondEntry.name);
}

function addStyleIssue(
    sourceFile: SourceFile,
    node: Node,
    ruleName: string,
    description: string,
): void {
    const location = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile));

    styleIssues.push({
        filePath: path.relative(repositoryRoot, sourceFile.fileName),
        lineNumber: location.line + 1,
        ruleName,
        description,
    });
}

function inspectBindingName(sourceFile: SourceFile, bindingName: BindingName | undefined): void {
    if (bindingName === undefined) {
        return;
    }

    if (isIdentifier(bindingName)) {
        inspectIdentifierName(sourceFile, bindingName);
        return;
    }

    if (isBindingPattern(bindingName)) {
        for (const bindingElement of bindingName.elements) {
            if (isBindingElement(bindingElement)) {
                if (
                    bindingElement.propertyName !== undefined &&
                    isIdentifier(bindingElement.propertyName)
                ) {
                    inspectIdentifierName(sourceFile, bindingElement.propertyName);
                }

                inspectBindingName(sourceFile, bindingElement.name);
            }
        }
    }
}

function inspectIdentifierName(sourceFile: SourceFile, identifier: Node & { text: string }): void {
    const identifierName = identifier.text;

    if (identifierName.length === 1) {
        addStyleIssue(
            sourceFile,
            identifier,
            "descriptive-names",
            `Replace the single-letter identifier '${identifierName}' with a descriptive name.`,
        );
        return;
    }

    if (discouragedShortNames.has(identifierName.toLowerCase())) {
        addStyleIssue(
            sourceFile,
            identifier,
            "descriptive-names",
            `Replace the abbreviated identifier '${identifierName}' with a complete descriptive name.`,
        );
    }
}

function inspectSourceNode(sourceFile: SourceFile, node: Node): void {
    if (isArrowFunction(node)) {
        addStyleIssue(
            sourceFile,
            node,
            "named-functions",
            "Use a named function declaration or class method instead of an arrow function.",
        );
    }

    if (isFunctionExpression(node) && node.name === undefined) {
        addStyleIssue(
            sourceFile,
            node,
            "named-functions",
            "Give function expressions a descriptive name or replace them with a declaration.",
        );
    }

    if (node.kind === SyntaxKind.AnyKeyword) {
        addStyleIssue(
            sourceFile,
            node,
            "precise-types",
            "Replace the explicit any type with a precise type or an unknown boundary type.",
        );
    }

    if (isVariableDeclaration(node) || isParameterDeclaration(node)) {
        inspectBindingName(sourceFile, node.name);
    }

    if (isFunctionDeclaration(node)) {
        if (node.name === undefined) {
            addStyleIssue(
                sourceFile,
                node,
                "named-functions",
                "Give function declarations a descriptive name.",
            );
        } else {
            inspectBindingName(sourceFile, node.name);
        }
    }

    if (
        isClassDeclaration(node) ||
        isInterfaceDeclaration(node) ||
        isTypeAliasDeclaration(node) ||
        isEnumDeclaration(node)
    ) {
        inspectBindingName(sourceFile, node.name);
    }

    if (isModuleDeclaration(node) && isIdentifier(node.name)) {
        inspectBindingName(sourceFile, node.name);
    }

    if (isTypeParameterDeclaration(node)) {
        inspectBindingName(sourceFile, node.name);
    }

    if (isImportClause(node) && node.name !== undefined) {
        inspectBindingName(sourceFile, node.name);
    }

    if (isImportSpecifier(node)) {
        inspectBindingName(sourceFile, node.name);
    }

    if (isNamespaceImport(node)) {
        inspectBindingName(sourceFile, node.name);
    }

    if (
        isGetAccessorDeclaration(node) ||
        isMethodDeclaration(node) ||
        isMethodSignatureDeclaration(node) ||
        isPropertyAssignment(node) ||
        isPropertyDeclaration(node) ||
        isPropertySignatureDeclaration(node) ||
        isSetAccessorDeclaration(node)
    ) {
        if (isIdentifier(node.name)) {
            inspectIdentifierName(sourceFile, node.name);
        }
    }

    node.forEachChild(inspectChildNode);

    function inspectChildNode(childNode: Node): void {
        inspectSourceNode(sourceFile, childNode);
    }
}

function compareStyleIssues(firstIssue: StyleIssue, secondIssue: StyleIssue): number {
    const pathOrder = firstIssue.filePath.localeCompare(secondIssue.filePath);

    if (pathOrder !== 0) {
        return pathOrder;
    }

    return firstIssue.lineNumber - secondIssue.lineNumber;
}

for (const sourcePath of sourcePaths) {
    collectTypeScriptFiles(sourcePath);
}

typeScriptFilePaths.push(path.join(repositoryRoot, "vite.config.ts"));
typeScriptFilePaths.sort(comparePaths);
const javaScriptViteConfigPath = path.join(repositoryRoot, "vite.config.js");

if (existsSync(javaScriptViteConfigPath)) {
    unsupportedJavaScriptFilePaths.push(javaScriptViteConfigPath);
}

for (const filePath of unsupportedJavaScriptFilePaths) {
    styleIssues.push({
        filePath: path.relative(repositoryRoot, filePath),
        lineNumber: 1,
        ruleName: "typescript-only",
        description: "Convert first-party JavaScript files to TypeScript.",
    });
}

const compilerApi = new API();

try {
    for (const filePath of typeScriptFilePaths) {
        const sourceText = readFileSync(filePath, "utf8");
        const sourceLease = compilerApi.createSourceFile(filePath, sourceText);

        try {
            inspectSourceNode(sourceLease.sourceFile, sourceLease.sourceFile);
        } finally {
            sourceLease.dispose();
        }
    }
} finally {
    compilerApi.close();
}

styleIssues.sort(compareStyleIssues);

if (styleIssues.length === 0) {
    console.log(`Style checks passed for ${typeScriptFilePaths.length} TypeScript files.`);
} else {
    for (const styleIssue of styleIssues) {
        console.error(
            `${styleIssue.filePath}:${styleIssue.lineNumber} [${styleIssue.ruleName}] ${styleIssue.description}`,
        );
    }

    console.error(
        `Found ${styleIssues.length} style issue(s) in ${typeScriptFilePaths.length} files.`,
    );
    process.exitCode = 1;
}
