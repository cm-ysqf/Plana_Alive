import test from 'node:test';
import assert from 'node:assert/strict';
import {appendDictation,chatDraftLimit} from '../src/dictation-draft.ts';

test('dictation inserts a complete and editable transcription without replacing a typed draft',()=>{
  assert.equal(appendDictation('先留着的草稿',' 新的一句。 '),'先留着的草稿\n新的一句。');
  assert.equal(appendDictation('先留着的草稿\n','新的一句。'),'先留着的草稿\n新的一句。');
  assert.equal(appendDictation('','先生、こんにちは。'),'先生、こんにちは。');
});
test('dictation respects the textarea limit without silently truncating text or accepting silence',()=>{
  assert.equal(appendDictation('草稿','\n '),null);
  assert.equal(appendDictation('啊'.repeat(chatDraftLimit-1),'哦'),null);
  assert.equal(appendDictation('啊'.repeat(chatDraftLimit-2),'哦')?.length,chatDraftLimit);
});
