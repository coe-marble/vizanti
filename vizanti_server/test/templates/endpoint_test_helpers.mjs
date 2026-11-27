export function createDocumentStub() {
	const created = [];
	function createElement(tagName) {
		const element = {
			tagName,
			children: [],
			listeners: {},
			className: '',
			value: '',
			hidden: false,
			disabled: false,
			checked: false,
			appendChild(child) {
				child.parentNode = this;
				this.children.push(child);
				return child;
			},
			addEventListener(type, listener) {
				this.listeners[type] = listener;
			},
		};
		Object.defineProperty(element, 'innerHTML', {
			get() { return ''; },
			set() { this.children = []; },
		});
		created.push(element);
		return element;
	}
	return {
		created,
		document: {
			createElement,
			createTextNode(textContent) { return { textContent }; },
		},
	};
}

export function withDocument(callback) {
	const originalDocument = global.document;
	const stub = createDocumentStub();
	global.document = stub.document;
	return Promise.resolve(callback(stub)).finally(() => {
		global.document = originalDocument;
	});
}

