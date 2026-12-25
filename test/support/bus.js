// The message bus of the collection (Message Send with a JSON envelope) in the tests
import { message } from './macro-harness.js';

export const envelope = (topic, data, from = 'Fake_Sender') => JSON.stringify({ v: 1, from, topic, data });

// mock -> { topic: data }: what the other macros published last
const peerStates = new WeakMap();

// A message from another macro arrives. It is the owner of the topic: with answering() it answers later queries with this state
export function fromPeer(mock, topic, data, from) {
  peerStates.set(mock, { ...peerStates.get(mock), [topic]: data });
  return message(mock, envelope(topic, data, from));
}

// A message of somebody who does not own the topic: the owner still answers with its own state
export const forged = (mock, topic, data) => message(mock, envelope(topic, data, 'Somebody'));

// extraCommands entry for Message Send of a device with macros that answer the queries of the macro under test
// (answers: { topic: data }, until fromPeer sends another state; a topic without an entry gets no answer)
export function answering(initial = {}, { from } = {}) {
  return {
    'message send': (args, _body, { mock, emitLater }) => {
      mock.records.push({ kind: 'message send', args });
      emitLater('Message Send', { Text: args?.Text });
      let sent;
      try {
        sent = JSON.parse(args?.Text);
      } catch {
        sent = undefined;
      }
      const topic = sent?.data?.topic;
      const answers = { ...initial, ...peerStates.get(mock) };
      if (sent?.topic === '$query' && Object.hasOwn(answers, topic)) emitLater('Message Send', { Text: envelope(topic, answers[topic], from) });
      return {};
    }
  };
}

// What the macro published: the envelopes on Message Send with the given topic
export const published = (mock, topic) => mock.recordsOf('message send')
  .map((record) => JSON.parse(record.args.Text)).filter((sent) => sent.topic === topic);
