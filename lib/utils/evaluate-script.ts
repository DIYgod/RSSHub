import type { Node } from 'oxc-parser';

import { parseScriptSource } from './parse-js';

type DataValue = string | number | boolean | null | undefined | DataValue[] | DataObject | ScriptDataError;
type DataObject = { [key: string]: DataValue };
type Scope = { values: DataObject; declarations?: Set<string>; parent?: Scope };
type Reference = { object: DataObject; key: string };

const globalNames = new Set(['window', 'globalThis', 'self']);
const unsafeKeys = new Set(['__proto__', 'prototype', 'constructor']);
const maxScriptLength = 2_000_000;
const maxSteps = 10000;
const maxDepth = 100;

// Reserve lexical bindings and hoisted var bindings without entering nested functions.
const declarationNames = (nodes: Node[], step: (depth: number) => void): Set<string> => {
    const names = new Set<string>();
    const pending = nodes.map((node) => ({ node, direct: true, depth: 0 }));
    const patterns: Array<{ node: Node; depth: number }> = [];
    while (pending.length) {
        const { node, direct, depth } = pending.pop()!;
        step(depth);
        let children: Node[] = [];
        switch (node.type) {
            case 'VariableDeclaration':
                if (direct || node.kind === 'var') {
                    patterns.push(...node.declarations.map((declaration) => ({ node: declaration.id, depth: depth + 1 })));
                }
                break;
            case 'FunctionDeclaration':
                // Block functions may also create an outer binding under Annex B.
                if (node.id) {
                    names.add(node.id.name);
                }
                break;
            case 'ClassDeclaration':
                if (direct && node.id) {
                    names.add(node.id.name);
                }
                break;
            case 'BlockStatement':
                children = node.body;
                break;
            case 'IfStatement':
                children = node.alternate ? [node.consequent, node.alternate] : [node.consequent];
                break;
            case 'ForStatement':
                children = node.init ? [node.init, node.body] : [node.body];
                break;
            case 'ForInStatement':
            case 'ForOfStatement':
                children = [node.left, node.body];
                break;
            case 'WhileStatement':
            case 'DoWhileStatement':
            case 'LabeledStatement':
            case 'WithStatement':
                children = [node.body];
                break;
            case 'SwitchStatement':
                children = node.cases.flatMap((entry) => entry.consequent);
                break;
            case 'TryStatement':
                children = [node.block, ...(node.handler ? [node.handler.body] : []), ...(node.finalizer ? [node.finalizer] : [])];
                break;
            default:
                break;
        }
        pending.push(...children.map((child) => ({ node: child, direct: false, depth: depth + 1 })));
    }
    while (patterns.length) {
        const { node, depth } = patterns.pop()!;
        step(depth);
        switch (node.type) {
            case 'Identifier':
                names.add(node.name);
                break;
            case 'ObjectPattern':
                patterns.push(...node.properties.map((property) => ({ node: property.type === 'RestElement' ? property.argument : property.value, depth: depth + 1 })));
                break;
            case 'ArrayPattern':
                for (const element of node.elements) {
                    if (element) {
                        patterns.push({ node: element, depth: depth + 1 });
                    }
                }
                break;
            case 'AssignmentPattern':
                patterns.push({ node: node.left, depth: depth + 1 });
                break;
            case 'RestElement':
                patterns.push({ node: node.argument, depth: depth + 1 });
                break;
            default:
                break;
        }
    }
    return names;
};

class ScriptDataError extends Error {}
class UnsafePropertyError extends ScriptDataError {}

const isKey = (value: DataValue): value is string | number => typeof value === 'string' || typeof value === 'number';
const isNumber = (value: DataValue): value is number => typeof value === 'number';
const isObject = (value: DataValue): value is DataObject | DataValue[] => typeof value === 'object' && value !== null && !(value instanceof ScriptDataError);

const propertyKey = (value: DataValue): string => {
    if (!isKey(value)) {
        throw new ScriptDataError('Script data property keys must be strings or numbers');
    }
    const key = String(value);
    if (unsafeKeys.has(key)) {
        throw new UnsafePropertyError(`Unsafe script data property: ${key}`);
    }
    return key;
};

const staticPath = (node: Node): string[] => {
    if (node.type === 'Identifier') {
        return [propertyKey(node.name)];
    }
    if (node.type === 'MemberExpression' && !node.optional) {
        const key = !node.computed && node.property.type === 'Identifier' ? node.property.name : node.property.type === 'Literal' && !('regex' in node.property) && !('bigint' in node.property) ? node.property.value : undefined;
        return [...staticPath(node.object), propertyKey(key)];
    }
    throw new ScriptDataError('Script data targets must be static property paths');
};

const normalizePath = (path: string[]) => (globalNames.has(path[0]) ? path.slice(1) : path);

const parseProgram = async (source: string, errorMessage: string) => {
    const { program, errors } = await parseScriptSource(source);
    if (errors.length) {
        throw new ScriptDataError(errorMessage);
    }
    return program;
};

const targetPath = async (target: string): Promise<string[]> => {
    const program = await parseProgram(target, 'Script data targets must be a single static property path');
    if (program.body.length !== 1 || program.body[0].type !== 'ExpressionStatement') {
        throw new ScriptDataError('Script data targets must be a single static property path');
    }
    const path = normalizePath(staticPath(program.body[0].expression));
    if (!path.length) {
        throw new ScriptDataError('Script data targets must name a property');
    }
    return path;
};

const readProperty = (object: DataValue, key: string): DataValue => {
    if (object instanceof ScriptDataError) {
        throw object;
    }
    if (!isObject(object)) {
        throw new ScriptDataError('Cannot read a property of non-object script data');
    }
    return Object.hasOwn(object, key) ? (object as DataObject)[key] : undefined;
};

/** Reads serialized data with a limited AST vocabulary; it never executes JavaScript. Sets become arrays and Maps become objects. */
const readScriptData = async <T>(source: string, target: string[], argumentIndex?: number, stepLimit = maxSteps): Promise<T> => {
    const root: Scope = { values: Object.create(null) };
    const poisonedAssignments = new WeakSet<Node>();
    let steps = 0;
    let captured = false;
    let callbackValue: DataValue;

    const step = (depth: number) => {
        if (++steps > stepLimit || depth > maxDepth) {
            throw new UnsafePropertyError('Script data exceeds the parsing complexity limit');
        }
    };

    const identifier = (name: string, scope: Scope): DataValue => {
        propertyKey(name);
        for (let current: Scope | undefined = scope; current; current = current.parent) {
            if (Object.hasOwn(current.values, name)) {
                const value = current.values[name];
                if (value instanceof ScriptDataError) {
                    throw value;
                }
                return value;
            }
        }
        if (globalNames.has(name)) {
            return root.values;
        }
        if (name === 'undefined') {
            return undefined;
        }
        throw new ScriptDataError(`Unknown script data variable: ${name}`);
    };

    const reference = (node: Node, scope: Scope, depth: number): Reference => {
        if (node.type === 'Identifier') {
            const key = propertyKey(node.name);
            if (globalNames.has(key)) {
                throw new ScriptDataError('Cannot replace script data global aliases');
            }
            let current = scope;
            while (current.parent && !Object.hasOwn(current.values, key)) {
                current = current.parent;
            }
            return { object: current.values, key };
        }
        if (node.type !== 'MemberExpression' || node.optional) {
            throw new ScriptDataError('Unsupported script data assignment target');
        }
        const object = evaluate(node.object, scope, depth + 1);
        const key = propertyKey(!node.computed && node.property.type === 'Identifier' ? node.property.name : evaluate(node.property, scope, depth + 1));
        if (!isObject(object)) {
            throw new ScriptDataError('Cannot assign a property of non-object script data');
        }
        if (Array.isArray(object) && (!/^(?:0|[1-9]\d*)$/.test(key) || Number(key) >= maxSteps)) {
            throw new ScriptDataError('Script data arrays require bounded numeric indexes');
        }
        return { object: object as DataObject, key };
    };

    const assertNotShadowed = (name: string, scope: Scope) => {
        for (let current: Scope | undefined = scope; current; current = current.parent) {
            if (Object.hasOwn(current.values, name) || current.declarations?.has(name)) {
                throw new ScriptDataError(`Shadowed ${name} constructors are not supported in script data`);
            }
        }
    };

    const evaluate = (node: Node, scope: Scope, depth: number): DataValue => {
        step(depth);
        switch (node.type) {
            case 'Literal':
                if ('regex' in node || 'bigint' in node) {
                    break;
                }
                return node.value;
            case 'Identifier':
                return identifier(node.name, scope);
            case 'ArrayExpression':
                return node.elements.map((element) => (element ? evaluate(element, scope, depth + 1) : undefined));
            case 'ObjectExpression': {
                const value: DataObject = Object.create(null);
                for (const property of node.properties) {
                    if (property.type !== 'Property' || property.kind !== 'init' || property.method) {
                        throw new ScriptDataError('Only ordinary script data object properties are supported');
                    }
                    const key = propertyKey(!property.computed && property.key.type === 'Identifier' ? property.key.name : evaluate(property.key, scope, depth + 1));
                    value[key] = evaluate(property.value, scope, depth + 1);
                }
                return value;
            }
            case 'MemberExpression': {
                const key = propertyKey(!node.computed && node.property.type === 'Identifier' ? node.property.name : evaluate(node.property, scope, depth + 1));
                return readProperty(evaluate(node.object, scope, depth + 1), key);
            }
            case 'UnaryExpression': {
                const value = evaluate(node.argument, scope, depth + 1);
                if (node.operator === 'void') {
                    return undefined;
                }
                if (node.operator === '!') {
                    return !value;
                }
                if (isNumber(value) && (node.operator === '-' || node.operator === '+')) {
                    return node.operator === '-' ? -value : value;
                }
                break;
            }
            case 'LogicalExpression': {
                const left = evaluate(node.left, scope, depth + 1);
                if ((node.operator === '||' && left) || (node.operator === '&&' && !left) || (node.operator === '??' && left !== undefined && left !== null)) {
                    return left;
                }
                return evaluate(node.right, scope, depth + 1);
            }
            case 'AssignmentExpression': {
                const { object, key } = reference(node.left, scope, depth + 1);
                try {
                    if (node.operator !== '=') {
                        throw new ScriptDataError('Only simple script data assignments are supported');
                    }
                    const value = evaluate(node.right, scope, depth + 1);
                    object[key] = value;
                    return value;
                } catch (error) {
                    if (error instanceof ScriptDataError) {
                        object[key] = error;
                        poisonedAssignments.add(node);
                    }
                    throw error;
                }
            }
            case 'SequenceExpression': {
                let value: DataValue;
                for (const expression of node.expressions) {
                    value = evaluate(expression, scope, depth + 1);
                }
                return value;
            }
            case 'NewExpression': {
                if (node.callee.type !== 'Identifier' || (node.callee.name !== 'Map' && node.callee.name !== 'Set') || node.arguments.length > 1) {
                    break;
                }
                assertNotShadowed(node.callee.name, scope);
                const entries = node.arguments.length ? (evaluate(node.arguments[0], scope, depth + 1) ?? []) : [];
                if (!Array.isArray(entries)) {
                    throw new ScriptDataError('Script data collections require array contents');
                }
                if (node.callee.name === 'Set') {
                    return [...new Set(entries)];
                }
                const value: DataObject = Object.create(null);
                for (const entry of entries) {
                    if (!Array.isArray(entry)) {
                        throw new ScriptDataError('Script data maps require key and value pairs');
                    }
                    value[propertyKey(entry[0])] = entry[1];
                }
                return value;
            }
            case 'CallExpression': {
                if (node.callee.type === 'Identifier' && node.callee.name === 'Array' && !node.optional && node.arguments.length === 1) {
                    assertNotShadowed('Array', scope);
                    const length = evaluate(node.arguments[0], scope, depth + 1);
                    if (!isNumber(length) || !Number.isInteger(length) || length < 0 || length >= maxSteps) {
                        throw new ScriptDataError('Script data arrays require bounded integer lengths');
                    }
                    steps += length;
                    step(depth);
                    const value: DataValue[] = [];
                    value.length = length;
                    return value;
                }
                if (argumentIndex !== undefined && matchesCallback(node.callee)) {
                    captured = false;
                    callbackValue = undefined;
                    const args = node.arguments.map((argument) => evaluate(argument, scope, depth + 1));
                    if (argumentIndex >= args.length) {
                        throw new ScriptDataError('Script data callback is missing its data argument');
                    }
                    callbackValue = args[argumentIndex];
                    captured = true;
                    return undefined;
                }
                const fn = node.callee;
                if ((fn.type !== 'FunctionExpression' && fn.type !== 'ArrowFunctionExpression') || fn.async || fn.generator) {
                    break;
                }
                const args = node.arguments.map((argument) => evaluate(argument, scope, depth + 1));
                const local: Scope = { values: Object.create(null), declarations: new Set(fn.type === 'FunctionExpression' && fn.id ? [fn.id.name] : []), parent: scope };
                for (const [index, parameter] of fn.params.entries()) {
                    if (parameter.type !== 'Identifier' || globalNames.has(parameter.name)) {
                        throw new ScriptDataError('Script data IIFEs require simple parameters');
                    }
                    const key = propertyKey(parameter.name);
                    local.values[key] = args[index];
                }
                if (!fn.body) {
                    break;
                }
                return fn.body.type === 'BlockStatement' ? statements(fn.body.body, local, depth + 1, true)?.value : evaluate(fn.body, local, depth + 1);
            }
            default:
                break;
        }
        throw new ScriptDataError(`Unsupported script data expression: ${node.type}`);
    };

    const matchesCallback = (node: Node): boolean => {
        try {
            const path = normalizePath(staticPath(node));
            return path.length === target.length && path.every((key, index) => key === target[index]);
        } catch (error) {
            if (error instanceof UnsafePropertyError) {
                throw error;
            }
            return false;
        }
    };

    const isCallbackGuard = (node: Node): boolean => {
        if (argumentIndex === undefined || node.type !== 'IfStatement' || node.alternate || node.test.type !== 'UnaryExpression' || node.test.operator !== '!') {
            return false;
        }
        const consequent = node.consequent.type === 'BlockStatement' && node.consequent.body.length === 1 ? node.consequent.body[0] : node.consequent;
        if (consequent.type !== 'ReturnStatement' || consequent.argument) {
            return false;
        }
        const path = normalizePath(staticPath(node.test.argument));
        return path.length > 0 && path.length < target.length && path.every((key, index) => key === target[index]);
    };

    const referencesKnownData = (node: Node, scope: Scope, depth: number): boolean => {
        step(depth);
        if (node.type === 'Identifier' || node.type === 'MemberExpression') {
            try {
                const path = staticPath(node);
                let value = identifier(path[0], scope);
                for (const key of path.slice(1)) {
                    if (!isObject(value) || !Object.hasOwn(value, key)) {
                        return value !== root.values;
                    }
                    value = readProperty(value, key);
                }
                return true;
            } catch (error) {
                if (error instanceof UnsafePropertyError) {
                    throw error;
                }
                if (node.type === 'Identifier') {
                    return false;
                }
            }
        }
        return Object.entries(node).some(([key, value]) => {
            if (key === 'parent') {
                return false;
            }
            const children = Array.isArray(value) ? value : [value];
            return children.some((child) => child?.type && referencesKnownData(child, scope, depth + 1));
        });
    };

    const statements = (nodes: Node[], scope: Scope, depth: number, strict: boolean): { value: DataValue } | undefined => {
        scope.declarations ??= new Set();
        const declarations = declarationNames(nodes, (extraDepth) => step(depth + extraDepth));
        for (const name of declarations) {
            scope.declarations.add(name);
        }
        for (const node of nodes) {
            step(depth);
            try {
                switch (node.type) {
                    case 'VariableDeclaration':
                        for (const declaration of node.declarations) {
                            if (declaration.id.type !== 'Identifier' || globalNames.has(declaration.id.name)) {
                                throw new ScriptDataError('Script data declarations require simple variable names');
                            }
                            const key = propertyKey(declaration.id.name);
                            try {
                                if (declaration.init || !Object.hasOwn(scope.values, key)) {
                                    scope.values[key] = declaration.init ? evaluate(declaration.init, scope, depth + 1) : undefined;
                                }
                            } catch (error) {
                                if (strict || !(error instanceof ScriptDataError) || error instanceof UnsafePropertyError || (declaration.init && referencesKnownData(declaration.init, scope, depth + 1))) {
                                    throw error;
                                }
                                scope.values[key] = error;
                            }
                        }
                        break;
                    case 'ExpressionStatement':
                        evaluate(node.expression, scope, depth + 1);
                        break;
                    case 'ReturnStatement':
                        return { value: node.argument ? evaluate(node.argument, scope, depth + 1) : undefined };
                    case 'EmptyStatement':
                        break;
                    default:
                        if (!isCallbackGuard(node)) {
                            throw new ScriptDataError(`Unsupported script data statement: ${node.type}`);
                        }
                }
            } catch (error) {
                // Ignore unrelated top-level application code; serializer IIFEs must be entirely supported.
                if (strict || !(error instanceof ScriptDataError) || error instanceof UnsafePropertyError) {
                    throw error;
                }
                // Failed simple assignments already poison their destination. Other unsupported code
                // must not silently leave stale data when it references a known serialized value.
                const isPoisonedAssignment =
                    node.type === 'ExpressionStatement' && node.expression.type === 'AssignmentExpression' && poisonedAssignments.has(node.expression) && !referencesKnownData(node.expression.right, scope, depth + 1);
                if (!isPoisonedAssignment && referencesKnownData(node, scope, depth + 1)) {
                    throw error;
                }
            }
        }
        return undefined;
    };

    const validate = (value: DataValue, ancestors = new Set<DataValue>(), depth = 0): void => {
        step(depth);
        if (value instanceof ScriptDataError) {
            throw value;
        }
        if (!isObject(value)) {
            return;
        }

        if (ancestors.has(value)) {
            throw new ScriptDataError('Cyclic script data is not supported');
        }
        ancestors.add(value);
        for (const child of Object.values(value)) {
            validate(child, ancestors, depth + 1);
        }
        ancestors.delete(value);
    };

    if (source.length > maxScriptLength) {
        throw new ScriptDataError('Script data source exceeds the size limit');
    }
    statements((await parseProgram(source, 'Script data source could not be parsed')).body, root, 0, false);
    let value: DataValue = root.values;
    if (argumentIndex === undefined) {
        for (const key of target) {
            if (!isObject(value) || !Object.hasOwn(value, key)) {
                if (value instanceof ScriptDataError) {
                    throw value;
                }
                throw new ScriptDataError('Script data target was not found');
            }
            value = readProperty(value, key);
        }
    } else {
        if (!captured) {
            throw new ScriptDataError('Script data callback was not found or could not be parsed');
        }
        value = callbackValue;
    }
    validate(value);
    return value as T;
};

export const evaluateScriptData = async <T = unknown>(source: string, target: string, stepLimit = maxSteps): Promise<T> => {
    const path = await targetPath(target);
    return readScriptData<T>(source, path, undefined, stepLimit);
};

/** Extracts a serialized callback argument without invoking the callback or any external function. */
export const evaluateScriptCallback = async <T = unknown>(source: string, callbackPath: string, argumentIndex = 2): Promise<T> => {
    const path = await targetPath(callbackPath);
    return readScriptData<T>(source, path, argumentIndex);
};
