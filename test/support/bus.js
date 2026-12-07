// The message bus of the collection (Message Send with a JSON envelope) in the tests
import { message } from './macro-harness.js';

export const envelope = (topic, data, from = 'Fake_Sender') => JSON.stringify({ v: 1, from, topic, data });

// A message from another macro arrives
export const fromPeer = (mock, topic, data, from) => message(mock, envelope(topic, data, from));

// extraCommands entry for Message Send of a device with macros that answer the queries of the macro under test
// (answers: { topic: data }; a topic without an entry gets no answer)
export function answering(answers, { from } = {}) {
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
      if (sent?.topic === '$query' && Object.hasOwn(answers, topic)) emitLater('Message Send', { Text: envelope(topic, answers[topic], from) });
      return {};
    }
  };
}

// What the macro published: the envelopes on Message Send with the given topic
export const published = (mock, topic) => mock.recordsOf('message send')
  .map((record) => JSON.parse(record.args.Text)).filter((sent) => sent.topic === topic);
