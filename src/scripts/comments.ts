// Public values: the anon key is safe to ship because row-level security (supabase/comments.sql)
// only allows reading and inserting comments.
const SUPABASE_URL = 'https://aheeqksbvnfathiotepw.supabase.co';
const SUPABASE_ANON_KEY = 'sb_publishable_es04heC0WuNbHmFHGAdgzQ_SW2qfkbr';

interface Comment {
	id: string;
	name: string;
	body: string;
	created_at: string;
}

function isComment(value: unknown): value is Comment {
	if (!value || typeof value !== 'object') {
		return false;
	}
	const comment = value as Partial<Comment>;
	return (
		typeof comment.id === 'string' &&
		typeof comment.name === 'string' &&
		typeof comment.body === 'string' &&
		typeof comment.created_at === 'string'
	);
}

async function request(path: string, init: RequestInit = {}) {
	const response = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
		...init,
		headers: {
			apikey: SUPABASE_ANON_KEY,
			Authorization: `Bearer ${SUPABASE_ANON_KEY}`,
			'Content-Type': 'application/json',
			...init.headers,
		},
	});
	if (!response.ok) {
		throw new Error(`The comments service returned HTTP ${response.status}.`);
	}
	return response;
}

function formatDate(value: string) {
	return new Intl.DateTimeFormat(undefined, {
		month: 'short',
		day: 'numeric',
		year: 'numeric',
	}).format(new Date(value));
}

export function initComments(post: string) {
	const section = document.querySelector<HTMLElement>('#comments');
	const form = document.querySelector<HTMLFormElement>('#comment-form');
	const list = document.querySelector<HTMLUListElement>('#comment-list');
	const message = document.querySelector<HTMLElement>('#comment-message');
	const submit = document.querySelector<HTMLButtonElement>('#comment-submit');

	if (!section || !form || !list || !message || !submit) {
		throw new Error('The comments section is missing required elements.');
	}

	const body = form.querySelector<HTMLTextAreaElement>('textarea');
	const toggle = document.querySelector<HTMLButtonElement>('#comments-toggle');

	function fitBody() {
		if (!body) return;
		body.style.height = 'auto';
		body.style.height = `${body.scrollHeight}px`;
	}

	function setOpen(open: boolean) {
		section!.classList.toggle('is-open', open);
		section!.inert = !open;
		toggle?.setAttribute('aria-expanded', String(open));
		if (open) {
			fitBody();
			window.setTimeout(() => {
				section!.scrollIntoView({ behavior: 'smooth', block: 'end' });
			}, 50);
		}
	}

	toggle?.addEventListener('click', () => setOpen(!section.classList.contains('is-open')));
	body?.addEventListener('input', fitBody);
	form.addEventListener('reset', () => window.setTimeout(fitBody));
	document.addEventListener('blog-reader-close', () => setOpen(false));

	if (!SUPABASE_URL || !SUPABASE_ANON_KEY) {
		message.textContent = 'Comments are not connected yet.';
		submit.disabled = true;
		return;
	}

	function renderComment(comment: Comment) {
		const item = document.createElement('li');
		item.className = 'comment';

		const meta = document.createElement('p');
		meta.className = 'comment-meta';
		meta.textContent = `${comment.name || 'Anonymous'} · ${formatDate(comment.created_at)}`;

		const body = document.createElement('p');
		body.className = 'comment-body';
		body.textContent = comment.body;

		item.append(meta, body);
		return item;
	}

	async function loadComments() {
		try {
			const response = await request(
				`comments?post=eq.${encodeURIComponent(post)}&select=id,name,body,created_at&order=created_at.desc&limit=100`,
			);
			const payload: unknown = await response.json();
			if (!Array.isArray(payload) || !payload.every(isComment)) {
				throw new Error('The comments service returned data in an unexpected format.');
			}
			list!.replaceChildren(...payload.map(renderComment));
		} catch (error) {
			console.error('Unable to load comments.', error);
			message!.textContent = 'Comments are unavailable right now.';
		}
	}

	form.addEventListener('submit', async (event) => {
		event.preventDefault();
		const data = new FormData(form);
		if (data.get('website')) {
			return;
		}

		const name = String(data.get('name') ?? '').trim().slice(0, 40);
		const body = String(data.get('body') ?? '').trim().slice(0, 1000);
		if (!body) {
			return;
		}

		submit.disabled = true;
		message.textContent = '';
		try {
			const response = await request('comments', {
				method: 'POST',
				headers: { Prefer: 'return=representation' },
				body: JSON.stringify({ post, name, body }),
			});
			const [created]: unknown[] = await response.json();
			if (!isComment(created)) {
				throw new Error('The comments service returned data in an unexpected format.');
			}
			list.prepend(renderComment(created));
			form.reset();
		} catch (error) {
			console.error('Unable to post the comment.', error);
			message.textContent = 'Your comment could not be posted. Please try again.';
		} finally {
			submit.disabled = false;
		}
	});

	void loadComments();
}
