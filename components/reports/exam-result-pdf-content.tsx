import { CheckCircle, XCircle } from "lucide-react"

interface ExamResultSummary {
  exam_title: string
  student_name: string
  score: number
  total_questions: number
}

interface ExamQuestionDetail {
  id: string
  question: string
  option_a: string
  option_b: string
  option_c: string
  option_d: string
  correct_answer: string
  student_answer: string
  is_correct: boolean
}

const CARDS_PER_CHUNK = 20

export function ExamResultPdfContent({
  attempt,
  questions,
}: {
  attempt: ExamResultSummary
  questions: ExamQuestionDetail[]
}) {
  const percentage = attempt.total_questions
    ? Math.round((attempt.score / attempt.total_questions) * 100)
    : 0

  const cards = questions.map((question, index) => ({ question, index }))
  const chunks = Array.from(
    { length: Math.ceil(cards.length / CARDS_PER_CHUNK) },
    (_, chunkIndex) =>
      cards.slice(chunkIndex * CARDS_PER_CHUNK, (chunkIndex + 1) * CARDS_PER_CHUNK)
  )

  return (
    <>
      <div data-pdf-section="header" className="flex flex-col gap-2 text-left">
        <h2 className="text-lg leading-none font-semibold">
          Exam Results: {attempt.exam_title}
        </h2>
        <p className="text-sm text-muted-foreground">
          Student: {attempt.student_name} | Score: {attempt.score}/{attempt.total_questions} ({percentage}%)
        </p>
      </div>

      <div className="mt-4 grid gap-4">
        {chunks.map((chunk, chunkIndex) => (
          <div key={chunkIndex} data-pdf-section="chunk" className="grid gap-4">
            {chunk.map(({ question: q, index }) => (
              <div
                key={q.id}
                data-pdf-section="card"
                className={`p-4 rounded-lg border ${
                  q.is_correct ? "bg-green-50 border-green-200" : "bg-red-50 border-red-200"
                }`}
              >
                <div className="flex items-start gap-3">
                  {q.is_correct ? (
                    <CheckCircle className="h-5 w-5 text-green-600 mt-0.5 flex-shrink-0" />
                  ) : (
                    <XCircle className="h-5 w-5 text-red-600 mt-0.5 flex-shrink-0" />
                  )}
                  <div className="flex-1">
                    <p className="font-medium mb-2">
                      {index + 1}. {q.question}
                    </p>
                    <div className="grid gap-1 text-sm">
                      {[
                        { key: "A", value: q.option_a },
                        { key: "B", value: q.option_b },
                        { key: "C", value: q.option_c },
                        { key: "D", value: q.option_d },
                      ]
                        .filter((opt) => opt.value)
                        .map((opt) => {
                          const isCorrect = opt.key === q.correct_answer
                          const isStudentAnswer = opt.key === q.student_answer
                          return (
                            <div
                              key={opt.key}
                              className={`p-2 rounded ${
                                isCorrect
                                  ? "bg-green-100 text-green-800 font-medium"
                                  : isStudentAnswer && !isCorrect
                                    ? "bg-red-100 text-red-800"
                                    : "bg-white"
                              }`}
                            >
                              <span className="font-semibold">{opt.key}.</span> {opt.value}
                              {isCorrect && " (Correct)"}
                              {isStudentAnswer && !isCorrect && " (Student's answer)"}
                            </div>
                          )
                        })}
                    </div>
                  </div>
                </div>
              </div>
            ))}
          </div>
        ))}
      </div>
    </>
  )
}
